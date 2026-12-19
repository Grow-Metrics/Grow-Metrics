/**
 * GrowMetrics — CORS-Friendly Google Apps Script Sync Engine
 * - POST uses Content-Type: text/plain;charset=utf-8 (avoids CORS preflight)
 * - GET uses simple cache-busted URLs (?t=...) with zero custom headers
 * - Supports upsert-by-ID (pending_update) and tombstone deletions (pendingDeletes)
 */

import { saveEnv, savePlant, saveSync, cleanNum, normalizePct, cleanText } from './storage.js';
import { getActiveRooms } from './state.js';
import { calcVPD, normalizeRoomName, formatTime12h } from './calc.js';

export function isRowSynced(state, row) {
  if (!row || !row.id) return true;
  if (row.syncStatus === 'pending' || row.syncStatus === 'pending_update') return false;
  if (row.syncStatus === 'synced') return true;
  const id = String(row.id);
  if (id.startsWith('live-') || id.startsWith('seed-')) return true;
  return state.sync.syncedIds.includes(id);
}

export function markRowPendingUpdate(state, row) {
  if (!row) return;
  row.syncStatus = 'pending_update';
  row.updatedAt = new Date().toISOString();
  state.sync.syncedIds = state.sync.syncedIds.filter(x => x !== row.id);
  saveSync(state);
}

export function recordDeletedRow(state, kind, row) {
  if (!row || !row.id) return;
  const wasSynced = row.syncStatus === 'synced' ||
    String(row.id).startsWith('live-') ||
    state.sync.syncedIds.includes(row.id);
  state.sync.syncedIds = state.sync.syncedIds.filter(x => x !== row.id);
  if (wasSynced) {
    const bucket = kind === 'env' ? state.sync.pendingDeletes.env : state.sync.pendingDeletes.plant;
    if (!bucket.includes(row.id)) bucket.push(row.id);
  }
  saveSync(state);
}

export function getPendingSyncSummary(state) {
  const env = (state.env || []).filter(r => !isRowSynced(state, r));
  const plant = (state.plant || []).filter(r => !isRowSynced(state, r));
  const deleteEnvIds = (state.sync.pendingDeletes && state.sync.pendingDeletes.env) || [];
  const deletePlantIds = (state.sync.pendingDeletes && state.sync.pendingDeletes.plant) || [];
  const total = env.length + plant.length + deleteEnvIds.length + deletePlantIds.length;
  return { env, plant, deleteEnvIds, deletePlantIds, total };
}

export function isValidAppsScriptUrl(url) {
  const cleaned = String(url || '').trim();
  return /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec(\?.*)?$/i.test(cleaned) ||
    /^https:\/\/script\.google\.com\/macros\/s\/.+/i.test(cleaned);
}

/**
 * Read-only GET check for onboarding & settings. Never sends a POST.
 */
export async function testSheetConnection(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url || !url.startsWith('https://')) {
    return { ok: false, message: 'Enter a valid HTTPS Google Apps Script Web App URL.' };
  }
  try {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(url + sep + 't=' + Date.now());
    if (!res.ok) return { ok: false, message: `Endpoint returned HTTP ${res.status}.` };
    const data = await res.json();
    if (!data || data.status !== 'ok') {
      return { ok: false, message: (data && data.message) || 'Unexpected JSON response format.' };
    }
    const envCount = Array.isArray(data.env) ? data.env.length : 0;
    const plantCount = Array.isArray(data.plant) ? data.plant.length : 0;
    return {
      ok: true,
      envCount,
      plantCount,
      message: `Connected! Found ${envCount} Environment and ${plantCount} Plant Data rows.`
    };
  } catch (err) {
    return { ok: false, message: `Connection failed: ${err.message || err}` };
  }
}

export async function pullLiveSheetData(state, onUpdated, manual = false) {
  if (state.pullInProgress) return { ok: false, skipped: true };
  const url = String(state.sync.webhookUrl || '').trim();
  if (!url || state.sync.mode !== 'sheets') {
    if (manual) return { ok: false, message: 'Configure a Google Apps Script Web App URL in Settings to pull live data.' };
    return { ok: false, skipped: true };
  }

  state.pullInProgress = true;
  if (onUpdated) onUpdated({ status: 'pulling' });

  try {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(url + sep + 't=' + Date.now());
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || data.status !== 'ok' || !Array.isArray(data.env) || !Array.isArray(data.plant)) {
      throw new Error((data && data.message) || 'Unexpected response format');
    }

    const rooms = getActiveRooms(state);
    const delEnvSet = new Set(state.sync.pendingDeletes.env || []);
    const delPlantSet = new Set(state.sync.pendingDeletes.plant || []);
    const nowIso = new Date().toISOString();

    const cleanedEnv = data.env.map((r, i) => {
      const id = cleanText(r.recordId || r.id) || `live-env-${i}`;
      const temp = cleanNum(r.temp);
      const rh = normalizePct(r.rh);
      let vpd = cleanNum(r.vpd);
      if (vpd === null && temp !== null && rh !== null) vpd = calcVPD(temp, rh);
      return {
        id,
        date: String(r.date || '').slice(0, 10),
        time: String(r.time || ''),
        room: normalizeRoomName(r.room, rooms),
        temp,
        rh,
        leafTemp: null,
        useLeafVpd: false,
        vpd,
        notes: cleanText(r.notes),
        syncStatus: 'synced',
        createdAt: nowIso,
        updatedAt: nowIso
      };
    }).filter(r => r.date && r.room && !delEnvSet.has(r.id));

    const cleanedPlant = data.plant.map((r, i) => {
      const id = cleanText(r.recordId || r.id) || `live-pd-${i}`;
      const ec = cleanNum(r.ec);
      const wc = normalizePct(r.wc);
      const lst = cleanNum(r.lst);
      const height = cleanNum(r.height);
      const sampleCount = cleanNum(r.sampleCount);
      return {
        id,
        date: String(r.date || '').slice(0, 10),
        room: normalizeRoomName(r.room, rooms),
        strain: cleanText(r.cultivar || r.strain),
        ec,
        wc,
        lst,
        height,
        nutrient: cleanText(r.nutrient),
        notes: cleanText(r.notes),
        samples: [],
        sampleCount: sampleCount !== null ? Math.max(1, Math.round(sampleCount)) : 1,
        syncStatus: 'synced',
        createdAt: nowIso,
        updatedAt: nowIso
      };
    }).filter(r => r.date && r.room && r.strain && !delPlantSet.has(r.id));

    // Preserve local unsynced/edited rows (they override pulled rows with the same ID)
    const pendingEnv = state.env.filter(r => !isRowSynced(state, r));
    const pendingEnvIds = new Set(pendingEnv.map(r => r.id));
    const mergedEnv = [
      ...cleanedEnv.filter(r => !pendingEnvIds.has(r.id)),
      ...pendingEnv
    ];

    const pendingPlant = state.plant.filter(r => !isRowSynced(state, r));
    const pendingPlantIds = new Set(pendingPlant.map(r => r.id));
    // Keep local samples[] if a synced row already had detailed samples locally
    const localSamplesById = new Map();
    state.plant.forEach(p => {
      if (Array.isArray(p.samples) && p.samples.length) localSamplesById.set(p.id, p.samples);
    });
    const mergedPlant = [
      ...cleanedPlant.filter(r => !pendingPlantIds.has(r.id)).map(r => {
        const localSamples = localSamplesById.get(r.id);
        return localSamples ? Object.assign({}, r, { samples: localSamples }) : r;
      }),
      ...pendingPlant
    ];

    state.env = mergedEnv;
    state.plant = mergedPlant;
    const newSynced = new Set(state.sync.syncedIds);
    cleanedEnv.forEach(r => { if (!pendingEnvIds.has(r.id)) newSynced.add(r.id); });
    cleanedPlant.forEach(r => { if (!pendingPlantIds.has(r.id)) newSynced.add(r.id); });
    state.sync.syncedIds = Array.from(newSynced);
    state.sync.lastPulledAt = nowIso;

    saveEnv(state);
    savePlant(state);
    saveSync(state);

    const msg = `Pulled live data (${cleanedEnv.length} Env · ${cleanedPlant.length} Plant rows)`;
    if (onUpdated) onUpdated({ status: 'pulled', message: msg, feedbackType: 'ok' });
    return { ok: true, message: msg, envCount: cleanedEnv.length, plantCount: cleanedPlant.length };
  } catch (err) {
    const msg = `Pull failed: ${err.message || err}. Showing local cached data.`;
    if (onUpdated) onUpdated({ status: 'error', message: msg, feedbackType: 'error' });
    return { ok: false, message: msg };
  } finally {
    state.pullInProgress = false;
  }
}

export async function syncToGoogleSheet(state, onUpdated) {
  if (state.syncInProgress) return { ok: false, skipped: true };
  const url = String(state.sync.webhookUrl || '').trim();
  if (!url) {
    return { ok: false, message: 'Add and save your Google Apps Script Web App URL before syncing.' };
  }

  const pending = getPendingSyncSummary(state);
  if (pending.total === 0) {
    return { ok: true, message: 'Everything is already synced (0 pending changes).', empty: true };
  }

  state.syncInProgress = true;
  if (onUpdated) onUpdated({ status: 'syncing', message: `Syncing ${pending.env.length} Env, ${pending.plant.length} Plant, ${pending.deleteEnvIds.length + pending.deletePlantIds.length} Deletes...`, feedbackType: 'info' });

  try {
    const envPayload = pending.env.map(r => ({
      recordId: r.id,
      date: r.date,
      time: formatTime12h(r.time),
      room: r.room,
      temp: r.temp,
      rh: r.rh,
      vpd: r.vpd,
      notes: r.notes || ''
    }));
    const plantPayload = pending.plant.map(r => ({
      recordId: r.id,
      date: r.date,
      room: r.room,
      cultivar: r.strain,
      strain: r.strain,
      ec: r.ec,
      wc: r.wc,
      lst: r.lst,
      height: r.height,
      nutrient: r.nutrient || '',
      sampleCount: r.sampleCount || 1,
      notes: r.notes || ''
    }));

    // Preserve CORS-friendly text/plain;charset=utf-8 header for Google Apps Script
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        upsertEnv: envPayload,
        upsertPlant: plantPayload,
        deleteEnvIds: pending.deleteEnvIds,
        deletePlantIds: pending.deletePlantIds
      })
    });

    const text = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* Apps Script occasionally wraps responses */ }

    if (!res.ok || (parsed && parsed.status === 'error')) {
      throw new Error((parsed && parsed.message) || `HTTP ${res.status}`);
    }

    const nowIso = new Date().toISOString();
    const syncedSet = new Set(state.sync.syncedIds);
    pending.env.forEach(r => { r.syncStatus = 'synced'; syncedSet.add(r.id); });
    pending.plant.forEach(r => { r.syncStatus = 'synced'; syncedSet.add(r.id); });
    state.sync.syncedIds = Array.from(syncedSet);
    state.sync.pendingDeletes = { env: [], plant: [] };
    state.sync.lastSyncedAt = nowIso;

    saveEnv(state);
    savePlant(state);
    saveSync(state);

    const added = (parsed && ((parsed.envAdded || 0) + (parsed.plantAdded || 0))) || 0;
    const updated = (parsed && ((parsed.envUpdated || 0) + (parsed.plantUpdated || 0))) || 0;
    const deleted = (parsed && ((parsed.envDeleted || 0) + (parsed.plantDeleted || 0))) || (pending.deleteEnvIds.length + pending.deletePlantIds.length);
    const msg = parsed
      ? `Synced! ${added} added · ${updated} updated · ${deleted} deleted.`
      : `Synced ${pending.env.length} Env & ${pending.plant.length} Plant rows.`;

    if (onUpdated) onUpdated({ status: 'synced', message: msg, feedbackType: 'ok' });
    return { ok: true, message: msg };
  } catch (err) {
    const msg = `Sync failed: ${err.message || err}. Confirm Web App access is set to "Anyone".`;
    if (onUpdated) onUpdated({ status: 'error', message: msg, feedbackType: 'error' });
    return { ok: false, message: msg };
  } finally {
    state.syncInProgress = false;
  }
}
