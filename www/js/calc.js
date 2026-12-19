/**
 * GrowMetrics — Telemetry Calculations, Averaging & Dynamic N-Week Cycle Engine
 */

import { getActiveRooms, getRoomByName, getRoomCycleWeeks, getStageWeekRanges } from './state.js';

export function normalizeRoomName(raw, rooms = []) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^veg(\s*room)?$/i.test(s)) {
    const exactVeg = rooms.find(r => r.name.toLowerCase() === 'veg');
    return exactVeg ? exactVeg.name : 'Veg';
  }
  const match = rooms.find(r => r.name.toLowerCase() === s.toLowerCase());
  return match ? match.name : s;
}

export function calcVPD(tempF, rhPct, leafF = null) {
  if (tempF === null || rhPct === null || !Number.isFinite(tempF) || !Number.isFinite(rhPct)) return null;
  const tAirC = (tempF - 32) * 5 / 9;
  const svpAir = 0.61078 * Math.exp((17.27 * tAirC) / (tAirC + 237.3));
  const avp = svpAir * (rhPct / 100);
  if (leafF !== null && Number.isFinite(leafF)) {
    const tLeafC = (leafF - 32) * 5 / 9;
    const svpLeaf = 0.61078 * Math.exp((17.27 * tLeafC) / (tLeafC + 237.3));
    return Math.round(Math.max(0, svpLeaf - avp) * 100) / 100;
  }
  return Math.round(Math.max(0, svpAir - avp) * 100) / 100;
}

export function daysBetween(d1, d2) {
  const a = new Date(d1 + 'T00:00:00');
  const b = new Date(d2 + 'T00:00:00');
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((b - a) / 86400000);
}

export function avg(arr) {
  const valid = (arr || []).filter(v => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number);
  if (!valid.length) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

export function roundDec(val, dec = 2) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return null;
  const f = Math.pow(10, dec);
  return Math.round(Number(val) * f) / f;
}

export function fmt(val, dec = 1, suffix = '') {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return Number(val).toFixed(dec) + suffix;
}

export function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[m]));
}

export function getCultivarKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function getStageKey(roomObj, weekNum, cycleWeeks = 9) {
  if (roomObj && (roomObj.type === 'veg' || roomObj.type === 'propagation')) return 'veg';
  if (typeof roomObj === 'string' && /^veg(\s*room)?$/i.test(roomObj)) return 'veg';
  const ranges = getStageWeekRanges(cycleWeeks);
  if (weekNum <= ranges.early[1]) return 'early';
  if (weekNum <= ranges.mid[1]) return 'mid';
  return 'late';
}

export function evalMetricStatus(val, range) {
  if (val === null || val === undefined || !Number.isFinite(Number(val)) || !Array.isArray(range)) return 'none';
  const [min, max] = range;
  const num = Number(val);
  if (num >= min && num <= max) return 'ok';
  const span = Math.max(0.1, max - min);
  const margin = span * 0.15;
  if (num >= min - margin && num <= max + margin) return 'warn';
  return 'alert';
}

/**
 * Computes independent per-metric averages from an array of sample readings.
 */
export function computeSampleAverages(samples) {
  const list = Array.isArray(samples) ? samples : [];
  const ecVals = list.map(s => s.ec).filter(v => v !== null && v !== undefined && Number.isFinite(Number(v)));
  const wcVals = list.map(s => s.wc).filter(v => v !== null && v !== undefined && Number.isFinite(Number(v)));
  const lstVals = list.map(s => s.lst).filter(v => v !== null && v !== undefined && Number.isFinite(Number(v)));
  const htVals = list.map(s => s.height).filter(v => v !== null && v !== undefined && Number.isFinite(Number(v)));
  return {
    ec: roundDec(avg(ecVals), 2),
    wc: roundDec(avg(wcVals), 1),
    lst: roundDec(avg(lstVals), 1),
    height: roundDec(avg(htVals), 1),
    counts: {
      total: list.length,
      ec: ecVals.length,
      wc: wcVals.length,
      lst: lstVals.length,
      height: htVals.length
    }
  };
}

/**
 * Combines saved records + active draft entries for a given (date, roomName) into
 * independent per-cultivar averages AND a rolled-up room average.
 */
export function computeRoomDayRollup(state, date, roomName) {
  const roomKey = String(roomName || '').trim().toLowerCase();
  const bucketKey = `${date}::${roomKey}`;
  const bucket = state.plantDrafts && state.plantDrafts[bucketKey];
  const byCultivar = new Map();

  // 1. Seed from saved plant records for (date, room)
  (state.plant || []).forEach(p => {
    if (p.date !== date || String(p.room || '').trim().toLowerCase() !== roomKey) return;
    const cKey = getCultivarKey(p.strain);
    if (!cKey) return;
    byCultivar.set(cKey, {
      key: cKey,
      strain: p.strain,
      ec: p.ec != null ? Number(p.ec) : null,
      wc: p.wc != null ? Number(p.wc) : null,
      lst: p.lst != null ? Number(p.lst) : null,
      height: p.height != null ? Number(p.height) : null,
      sampleCount: p.sampleCount || (Array.isArray(p.samples) && p.samples.length ? p.samples.length : 1),
      nutrient: p.nutrient || '',
      status: p.syncStatus === 'pending_update' ? 'modified' : 'saved',
      savedRecordId: p.id,
      source: 'saved'
    });
  });

  // 2. Overlay any unsaved / modified drafts from the multi-reading averager
  if (bucket && bucket.strains) {
    Object.entries(bucket.strains).forEach(([cKey, draft]) => {
      if (!draft) return;
      const samples = Array.isArray(draft.samples) ? draft.samples : [];
      if (!samples.length && !draft.savedRecordId) return;
      const avgs = samples.length
        ? computeSampleAverages(samples)
        : (draft.computedAvg || { ec: null, wc: null, lst: null, height: null });
      const prev = byCultivar.get(cKey);
      byCultivar.set(cKey, {
        key: cKey,
        strain: draft.strain || (prev && prev.strain) || cKey,
        ec: avgs.ec,
        wc: avgs.wc,
        lst: avgs.lst,
        height: avgs.height,
        sampleCount: samples.length || (prev ? prev.sampleCount : 0),
        nutrient: draft.nutrient || (prev && prev.nutrient) || '',
        status: draft.status || (draft.savedRecordId ? 'saved' : 'draft'),
        savedRecordId: draft.savedRecordId || (prev ? prev.savedRecordId : null),
        source: 'draft'
      });
    });
  }

  const perCultivar = Array.from(byCultivar.values()).sort((a, b) => a.strain.localeCompare(b.strain));
  const totalSamples = perCultivar.reduce((sum, c) => sum + (c.sampleCount || 0), 0);

  return {
    perCultivar,
    roomAverage: {
      ec: roundDec(avg(perCultivar.map(c => c.ec)), 2),
      wc: roundDec(avg(perCultivar.map(c => c.wc)), 1),
      lst: roundDec(avg(perCultivar.map(c => c.lst)), 1),
      height: roundDec(avg(perCultivar.map(c => c.height)), 1),
      cultivarCount: perCultivar.length,
      totalSamples
    }
  };
}

export function formatTime12h(t24) {
  if (!t24) return '';
  if (/am|pm/i.test(t24)) return t24;
  const parts = String(t24).split(':');
  if (parts.length < 2) return t24;
  let h = parseInt(parts[0], 10);
  const m = parts[1].slice(0, 2);
  if (!Number.isFinite(h)) return t24;
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
}

export function getTodayDateStr() {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function getCurrentTimeStr() {
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function buildCycleStats(state, roomObj, num, start, end, strains, isActive) {
  const room = roomObj.name;
  const isContinuous = roomObj.type === 'veg' || roomObj.type === 'propagation';
  const totalWeeks = isContinuous ? 0 : getRoomCycleWeeks(state, roomObj);
  const spanDays = Math.max(1, daysBetween(start, end) + 1);
  const weekNum = isContinuous ? 0 : Math.min(totalWeeks, Math.max(1, Math.ceil(spanDays / 7)));
  const stageKey = getStageKey(roomObj, weekNum, totalWeeks || 9);

  const envRows = state.env.filter(e => e.room === room && e.date >= start && e.date <= end);
  const plantRows = state.plant.filter(p => p.room === room && p.date >= start && p.date <= end);

  // Per-cultivar averages inside this cycle
  const byCultivar = {};
  plantRows.forEach(p => {
    const key = getCultivarKey(p.strain);
    if (!key) return;
    if (!byCultivar[key]) byCultivar[key] = { strain: p.strain, ecs: [], wcs: [], lsts: [], heights: [], count: 0 };
    byCultivar[key].ecs.push(p.ec);
    byCultivar[key].wcs.push(p.wc);
    byCultivar[key].lsts.push(p.lst);
    byCultivar[key].heights.push(p.height);
    byCultivar[key].count++;
  });
  const cultivarStats = Object.values(byCultivar).map(c => ({
    strain: c.strain,
    avgEc: roundDec(avg(c.ecs), 2),
    avgWc: roundDec(avg(c.wcs), 1),
    avgLst: roundDec(avg(c.lsts), 1),
    avgHeight: roundDec(avg(c.heights), 1),
    count: c.count
  })).sort((a, b) => a.strain.localeCompare(b.strain));

  // Height gain & stretch rate (inches/week)
  const heightRows = plantRows.filter(p => p.height !== null && Number.isFinite(Number(p.height))).sort((a, b) => a.date.localeCompare(b.date));
  let heightGain = null;
  let stretchRate = null;
  let latestHeight = null;
  if (heightRows.length) {
    const byDateH = {};
    heightRows.forEach(p => {
      if (!byDateH[p.date]) byDateH[p.date] = [];
      byDateH[p.date].push(Number(p.height));
    });
    const hDates = Object.keys(byDateH).sort();
    latestHeight = avg(byDateH[hDates[hDates.length - 1]]);
    if (hDates.length >= 2) {
      const firstAvg = avg(byDateH[hDates[0]]);
      const dSpan = Math.max(1, daysBetween(hDates[0], hDates[hDates.length - 1]));
      heightGain = latestHeight - firstAvg;
      stretchRate = (heightGain / dSpan) * 7;
    }
  }

  const codePrefix = room.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'RM';
  return {
    id: isContinuous ? `${codePrefix}-CONT` : `${codePrefix}-C${num}`,
    room,
    roomType: roomObj.type,
    num,
    start,
    end,
    spanDays,
    weekNum,
    totalWeeks,
    stageKey,
    isActive,
    strains,
    cultivarStats,
    avgTemp: roundDec(avg(envRows.map(e => e.temp)), 1),
    avgRh: roundDec(avg(envRows.map(e => e.rh)), 1),
    avgVpd: roundDec(avg(envRows.map(e => e.vpd)), 2),
    avgLst: roundDec(avg(plantRows.map(p => p.lst)), 1),
    avgEc: roundDec(avg(plantRows.map(p => p.ec)), 2),
    avgWc: roundDec(avg(plantRows.map(p => p.wc)), 1),
    latestHeight: roundDec(latestHeight, 1),
    heightGain: roundDec(heightGain, 1),
    stretchRate: roundDec(stretchRate, 1),
    envCount: envRows.length,
    plantCount: plantRows.length
  };
}

export function detectAllCycles(state) {
  const byRoomDate = {};
  (state.plant || []).forEach(p => {
    if (!p.room || !p.date || !p.strain) return;
    if (!byRoomDate[p.room]) byRoomDate[p.room] = {};
    if (!byRoomDate[p.room][p.date]) byRoomDate[p.room][p.date] = new Set();
    byRoomDate[p.room][p.date].add(p.strain);
  });

  const activeRooms = getActiveRooms(state);
  const cycles = [];

  activeRooms.forEach(roomObj => {
    const room = roomObj.name;
    const dateMap = byRoomDate[room] || {};
    const dates = Object.keys(dateMap).sort();
    if (!dates.length) return;

    if (roomObj.type === 'veg' || roomObj.type === 'propagation') {
      const recentDates = dates.slice(-7);
      const recentStrains = new Set();
      recentDates.forEach(d => dateMap[d].forEach(s => recentStrains.add(s)));
      cycles.push(buildCycleStats(state, roomObj, 1, dates[0], dates[dates.length - 1], Array.from(recentStrains).sort(), true));
      return;
    }

    const rawCycles = [];
    let cur = null;
    dates.forEach(d => {
      const s = dateMap[d];
      if (!cur) {
        cur = { start: d, end: d, strains: new Set(s), lastDate: d };
      } else {
        const gap = daysBetween(cur.lastDate, d);
        let overlap = 0;
        s.forEach(st => { if (cur.strains.has(st)) overlap++; });
        const unionSize = new Set([...cur.strains, ...s]).size;
        const jacc = unionSize ? overlap / unionSize : 0;
        if (gap > 14 || overlap === 0 || (gap >= 5 && jacc < 0.30)) {
          rawCycles.push(cur);
          cur = { start: d, end: d, strains: new Set(s), lastDate: d };
        } else {
          cur.end = d;
          s.forEach(st => cur.strains.add(st));
          cur.lastDate = d;
        }
      }
    });
    if (cur) rawCycles.push(cur);

    rawCycles.forEach((c, idx) => {
      const isActive = idx === rawCycles.length - 1;
      cycles.push(buildCycleStats(state, roomObj, idx + 1, c.start, c.end, Array.from(c.strains).sort(), isActive));
    });
  });

  state.cycles = cycles;
  return cycles;
}

export function getActiveCycleForRoom(state, roomName) {
  const roomCycles = (state.cycles || []).filter(c => c.room === roomName);
  return roomCycles.length ? roomCycles[roomCycles.length - 1] : null;
}

export function getLatestRoomSnapshot(state, roomName) {
  const roomObj = getRoomByName(state, roomName) || {
    name: roomName,
    type: /^veg(\s*room)?$/i.test(roomName) ? 'veg' : 'production',
    cycleWeeks: null
  };
  const totalWeeks = getRoomCycleWeeks(state, roomObj);

  const envRows = (state.env || [])
    .filter(e => e.room === roomName)
    .slice()
    .sort((a, b) => (a.date + ' ' + (a.time || '')).localeCompare(b.date + ' ' + (b.time || '')));
  const latestEnv = envRows.length ? envRows[envRows.length - 1] : null;

  const plantRows = (state.plant || [])
    .filter(p => p.room === roomName)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));
  const latestPlantDate = plantRows.length ? plantRows[plantRows.length - 1].date : null;
  const latestPlants = latestPlantDate ? plantRows.filter(p => p.date === latestPlantDate) : [];

  const lstRows = plantRows.filter(p => p.lst !== null && Number.isFinite(Number(p.lst)));
  const latestLstDate = lstRows.length ? lstRows[lstRows.length - 1].date : null;
  const latestLst = latestLstDate ? roundDec(avg(lstRows.filter(p => p.date === latestLstDate).map(p => p.lst)), 1) : null;

  // Independent per-cultivar summary for the latest plant date
  const perCultivarLatest = latestPlants.map(p => ({
    id: p.id,
    strain: p.strain,
    ec: p.ec != null ? Number(p.ec) : null,
    wc: p.wc != null ? Number(p.wc) : null,
    lst: p.lst != null ? Number(p.lst) : null,
    height: p.height != null ? Number(p.height) : null,
    sampleCount: p.sampleCount || 1
  })).sort((a, b) => a.strain.localeCompare(b.strain));

  const latestEc = perCultivarLatest.length ? roundDec(avg(perCultivarLatest.map(p => p.ec)), 2) : null;
  const latestWc = perCultivarLatest.length ? roundDec(avg(perCultivarLatest.map(p => p.wc)), 1) : null;

  const cycle = getActiveCycleForRoom(state, roomName);
  const stageKey = cycle ? cycle.stageKey : getStageKey(roomObj, 1, totalWeeks || 9);
  const tBand = state.targets[stageKey] || state.targets.mid;

  const tempStatus = latestEnv ? evalMetricStatus(latestEnv.temp, tBand.temp) : 'none';
  const rhStatus = latestEnv ? evalMetricStatus(latestEnv.rh, tBand.rh) : 'none';
  const vpdStatus = latestEnv ? evalMetricStatus(latestEnv.vpd, tBand.vpd) : 'none';

  const statuses = [tempStatus, rhStatus, vpdStatus];
  let overall = 'ok';
  if (statuses.includes('alert')) overall = 'alert';
  else if (statuses.includes('warn')) overall = 'warn';
  else if (!latestEnv) overall = 'none';

  return {
    room: roomName,
    roomObj,
    totalWeeks,
    latestEnv,
    latestLst,
    latestLstDate,
    latestEc,
    latestWc,
    latestPlantDate,
    perCultivarLatest,
    activeStrains: perCultivarLatest.length
      ? Array.from(new Set(perCultivarLatest.map(p => p.strain)))
      : (cycle ? cycle.strains : []),
    cycle,
    stageKey,
    tBand,
    tempStatus,
    rhStatus,
    vpdStatus,
    overall
  };
}
