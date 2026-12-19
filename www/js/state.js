/**
 * GrowMetrics — Centralized Blank State, Defaults & BYO Apps Script Template
 * Zero hardcoded datasets, Sheet IDs, room histories, or private URLs.
 */

export const ROOM_COLOR_PALETTE = [
  '#10b981', // Emerald
  '#06b6d4', // Cyan
  '#f59e0b', // Amber
  '#a855f7', // Violet
  '#ec4899', // Pink
  '#84cc16', // Lime
  '#38bdf8', // Sky
  '#fb7185'  // Rose
];

export const ROOM_TYPES = [
  { value: 'veg', label: 'Vegetative (Continuous)' },
  { value: 'production', label: 'Production / Bloom (Cycle)' },
  { value: 'propagation', label: 'Propagation / Clone' },
  { value: 'drying', label: 'Drying / Curing' }
];

export const DEFAULT_TARGETS = {
  veg:   { label: 'Vegetative / Propagation', weeks: 'Continuous', temp: [76, 84], rh: [65, 75], vpd: [0.80, 1.10] },
  early: { label: 'Early Production (Stretch)', weeks: 'Weeks 1–3', temp: [76, 83], rh: [60, 70], vpd: [1.00, 1.25] },
  mid:   { label: 'Mid Production (Bulk)',      weeks: 'Weeks 4–6', temp: [75, 81], rh: [55, 65], vpd: [1.15, 1.40] },
  late:  { label: 'Late Production (Ripen)',    weeks: 'Weeks 7–9', temp: [68, 77], rh: [45, 55], vpd: [1.30, 1.60] }
};

export const ROOM_PRESETS = {
  standard4: {
    label: '4-Room CEA (Veg + Production 1–3)',
    rooms: [
      { id: 'rm-veg', name: 'Veg', type: 'veg', color: '#10b981', cycleWeeks: null, active: true, sortOrder: 0 },
      { id: 'rm-p1', name: 'Room 1', type: 'production', color: '#06b6d4', cycleWeeks: null, active: true, sortOrder: 1 },
      { id: 'rm-p2', name: 'Room 2', type: 'production', color: '#f59e0b', cycleWeeks: null, active: true, sortOrder: 2 },
      { id: 'rm-p3', name: 'Room 3', type: 'production', color: '#a855f7', cycleWeeks: null, active: true, sortOrder: 3 }
    ]
  },
  starter2: {
    label: '2-Room Starter (Veg + Room 1)',
    rooms: [
      { id: 'rm-veg', name: 'Veg', type: 'veg', color: '#10b981', cycleWeeks: null, active: true, sortOrder: 0 },
      { id: 'rm-p1', name: 'Room 1', type: 'production', color: '#06b6d4', cycleWeeks: null, active: true, sortOrder: 1 }
    ]
  },
  empty: {
    label: 'Start Empty (Add Custom Rooms)',
    rooms: []
  }
};

export const APPS_SCRIPT_TEMPLATE = `/**
 * GrowMetrics — Blank Bring-Your-Own Google Sheet Backend
 * 1. Create a Google Sheet and copy its ID from the URL.
 * 2. Paste it into SHEET_ID below.
 * 3. Deploy -> New deployment -> Web app (Execute as: Me, Access: Anyone).
 * 4. Redeploy updates via Manage deployments -> Edit -> New version -> Deploy.
 */
const SHEET_ID = 'PASTE_YOUR_GOOGLE_SHEET_ID_HERE';
const ENV_SHEET_NAME = 'Environment';
const PLANT_SHEET_NAME = 'Plant Data';
const ENV_HEADERS = ['Date', 'Time', 'Room', 'Room Temp (°F)', 'Relative Humidity (%)', 'VPD (kPa)', 'Notes', 'Record ID'];
const PLANT_HEADERS = ['Date', 'Room', 'Cultivar', 'Average EC', 'Average WC (%)', 'Leaf Temp (°F)', 'Plant Height (in)', 'Nutrient Program', 'Sample Count', 'Notes', 'Record ID'];

function normNum(val) {
  if (val === '' || val == null) return null;
  const cleaned = String(val).replace(/[% ,]/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
function normDate(val, tz) {
  if (!val) return '';
  if (val instanceof Date) return Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  return String(val).trim().slice(0, 10);
}
function normTime(val, tz) {
  if (!val) return '';
  if (val instanceof Date) return Utilities.formatDate(val, tz, 'HH:mm');
  return String(val).trim();
}
function normRoom(val) {
  const s = String(val || '').trim();
  return /^veg(\\s*room)?$/i.test(s) ? 'Veg' : s;
}
function normText(val) {
  const s = String(val == null ? '' : val).trim();
  return s === '],[' ? '' : s;
}
function getOrCreateSheet(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
    return sheet;
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}
function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function ensureConfiguredSheet() {
  if (!SHEET_ID || SHEET_ID === 'PASTE_YOUR_GOOGLE_SHEET_ID_HERE') {
    throw new Error('SHEET_ID is not configured.');
  }
  return SpreadsheetApp.openById(SHEET_ID);
}
function buildRecordIdIndex(sheet, idCol) {
  const last = sheet.getLastRow();
  const map = {};
  if (last <= 1) return map;
  const vals = sheet.getRange(2, idCol, last - 1, 1).getValues();
  for (let i = 0; i < vals.length; i++) {
    const id = String(vals[i][0] || '').trim();
    if (id) map[id] = i + 2;
  }
  return map;
}
function deleteRowsByIds(sheet, idCol, ids) {
  if (!Array.isArray(ids) || !ids.length) return 0;
  const wanted = {};
  ids.forEach(id => { const k = String(id || '').trim(); if (k) wanted[k] = true; });
  const last = sheet.getLastRow();
  if (last <= 1) return 0;
  const vals = sheet.getRange(2, idCol, last - 1, 1).getValues();
  const rows = [];
  for (let i = 0; i < vals.length; i++) {
    const id = String(vals[i][0] || '').trim();
    if (id && wanted[id]) rows.push(i + 2);
  }
  rows.sort((a, b) => b - a).forEach(r => sheet.deleteRow(r));
  return rows.length;
}
function upsertRows(sheet, items, idCol, mapper) {
  if (!Array.isArray(items) || !items.length) return { added: 0, updated: 0 };
  const idx = buildRecordIdIndex(sheet, idCol);
  const toAppend = [];
  let updated = 0;
  items.forEach(item => {
    const id = String(item.recordId || item.id || '').trim();
    const row = mapper(item);
    if (id && idx[id]) { sheet.getRange(idx[id], 1, 1, row.length).setValues([row]); updated++; }
    else toAppend.push(row);
  });
  if (toAppend.length) sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, toAppend[0].length).setValues(toAppend);
  return { added: toAppend.length, updated };
}
function doGet(e) {
  try {
    const ss = ensureConfiguredSheet();
    const tz = ss.getSpreadsheetTimeZone() || 'UTC';
    const es = getOrCreateSheet(ss, ENV_SHEET_NAME, ENV_HEADERS);
    const el = es.getLastRow();
    const env = (el > 1 ? es.getRange(2, 1, el - 1, ENV_HEADERS.length).getValues() : []).map((r, i) => {
      let rh = normNum(r[4]);
      if (rh !== null && rh > 0 && rh <= 1) rh = Math.round(rh * 10000) / 100;
      return { recordId: normText(r[7]) || ('live-env-' + (i + 2)), date: normDate(r[0], tz), time: normTime(r[1], tz), room: normRoom(r[2]), temp: normNum(r[3]), rh, vpd: normNum(r[5]), notes: normText(r[6]) };
    }).filter(r => r.date && r.room);
    const ps = getOrCreateSheet(ss, PLANT_SHEET_NAME, PLANT_HEADERS);
    const pl = ps.getLastRow();
    const plant = (pl > 1 ? ps.getRange(2, 1, pl - 1, PLANT_HEADERS.length).getValues() : []).map((r, i) => {
      let wc = normNum(r[4]);
      if (wc !== null && wc > 0 && wc <= 1) wc = Math.round(wc * 10000) / 100;
      const sc = normNum(r[8]);
      return { recordId: normText(r[10]) || ('live-pd-' + (i + 2)), date: normDate(r[0], tz), room: normRoom(r[1]), strain: normText(r[2]), ec: normNum(r[3]), wc, lst: normNum(r[5]), height: normNum(r[6]), nutrient: normText(r[7]), sampleCount: sc !== null ? Math.max(1, Math.round(sc)) : null, notes: normText(r[9]) };
    }).filter(r => r.date && r.room && r.strain);
    return jsonResponse({ status: 'ok', updatedAt: new Date().toISOString(), env, plant });
  } catch (err) { return jsonResponse({ status: 'error', message: String(err) }); }
}
function doPost(e) {
  try {
    const p = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const ss = ensureConfiguredSheet();
    const es = getOrCreateSheet(ss, ENV_SHEET_NAME, ENV_HEADERS);
    const ps = getOrCreateSheet(ss, PLANT_SHEET_NAME, PLANT_HEADERS);
    const envDeleted = deleteRowsByIds(es, 8, p.deleteEnvIds);
    const plantDeleted = deleteRowsByIds(ps, 11, p.deletePlantIds);
    const envItems = [].concat(p.upsertEnv || [], p.env || []);
    const plantItems = [].concat(p.upsertPlant || [], p.plant || []);
    const envRes = upsertRows(es, envItems, 8, r => [r.date || '', r.time || '', r.room || '', r.temp != null ? Number(r.temp) : '', r.rh != null ? Number(r.rh) : '', r.vpd != null ? Number(r.vpd) : '', normText(r.notes), String(r.recordId || r.id || '').trim()]);
    const plantRes = upsertRows(ps, plantItems, 11, r => [r.date || '', r.room || '', normText(r.cultivar || r.strain), r.ec != null ? Number(r.ec) : '', r.wc != null ? Number(r.wc) / 100 : '', r.lst != null ? Number(r.lst) : '', r.height != null ? Number(r.height) : '', normText(r.nutrient), r.sampleCount != null ? Number(r.sampleCount) : '', normText(r.notes), String(r.recordId || r.id || '').trim()]);
    return jsonResponse({ status: 'ok', envAdded: envRes.added, envUpdated: envRes.updated, envDeleted, plantAdded: plantRes.added, plantUpdated: plantRes.updated, plantDeleted });
  } catch (err) { return jsonResponse({ status: 'error', message: String(err) }); }
}`;

export function createDefaultFacility() {
  return {
    schemaVersion: 1,
    onboardingCompleted: false,
    facilityName: '',
    operatorName: '',
    defaultCycleWeeks: 9,
    rooms: []
  };
}

export function createDefaultSync() {
  return {
    mode: 'local', // 'local' | 'sheets'
    webhookUrl: '',
    lastSyncedAt: null,
    lastPulledAt: null,
    syncedIds: [],
    pendingDeletes: { env: [], plant: [] }
  };
}

export function createBlankState() {
  return {
    view: 'overview',
    facility: createDefaultFacility(),
    env: [],
    plant: [],
    plantDrafts: {}, // keyed by `${date}::${roomKey}` -> { activeStrainKey, strains: { [k]: draft } }
    targets: JSON.parse(JSON.stringify(DEFAULT_TARGETS)),
    changes: [],
    sync: createDefaultSync(),
    syncInProgress: false,
    pullInProgress: false,
    cycles: [],
    activeMetric: 'vpd',
    dateRange: '30',
    selectedRooms: new Set(),
    bandStage: 'auto',
    logTab: 'env',
    loggerRoom: '',
    loggerDate: '',
    loggerTime: '',
    compareCycleIds: [],
    compareMode: 'climate',
    mainChart: null,
    compareChart: null,
    onStateChange: null
  };
}

export function generateId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function getActiveRooms(state) {
  const configured = (state.facility && Array.isArray(state.facility.rooms))
    ? state.facility.rooms.filter(r => r && r.active !== false).slice().sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
    : [];
  const names = new Set(configured.map(r => r.name));
  // Include any rooms referenced in logged/imported data so zero rows are hidden
  const extras = [];
  const checkExtra = name => {
    const clean = String(name || '').trim();
    if (clean && !names.has(clean)) {
      names.add(clean);
      extras.push({
        id: 'rm-ext-' + clean.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: clean,
        type: /^veg(\s*room)?$/i.test(clean) ? 'veg' : 'production',
        color: ROOM_COLOR_PALETTE[(configured.length + extras.length) % ROOM_COLOR_PALETTE.length],
        cycleWeeks: null,
        active: true,
        sortOrder: configured.length + extras.length
      });
    }
  };
  (state.env || []).forEach(e => checkExtra(e.room));
  (state.plant || []).forEach(p => checkExtra(p.room));
  return [...configured, ...extras];
}

export function getRoomByName(state, name) {
  const target = String(name || '').trim().toLowerCase();
  return getActiveRooms(state).find(r => r.name.toLowerCase() === target) || null;
}

export function getRoomColor(state, name) {
  const room = getRoomByName(state, name);
  if (room && room.color) return room.color;
  let hash = 0;
  const s = String(name || '');
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) | 0;
  return ROOM_COLOR_PALETTE[Math.abs(hash) % ROOM_COLOR_PALETTE.length];
}

export function getRoomCycleWeeks(state, roomOrName) {
  const room = typeof roomOrName === 'string' ? getRoomByName(state, roomOrName) : roomOrName;
  if (room && (room.type === 'veg' || room.type === 'propagation')) return 0;
  const custom = room && Number(room.cycleWeeks);
  if (Number.isFinite(custom) && custom >= 1) return Math.round(custom);
  const def = Number(state.facility && state.facility.defaultCycleWeeks);
  return (Number.isFinite(def) && def >= 1) ? Math.round(def) : 9;
}

export function getStageWeekRanges(cycleWeeks) {
  const n = Math.max(3, Math.round(Number(cycleWeeks) || 9));
  const eEnd = Math.max(1, Math.ceil(n / 3));
  const mEnd = Math.max(eEnd + 1, Math.ceil((2 * n) / 3));
  return {
    early: [1, eEnd],
    mid: [eEnd + 1, mEnd],
    late: [mEnd + 1, n]
  };
}
