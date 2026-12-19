/**
 * GrowMetrics — Live Overview View (KPI Strip, Alerts, Dynamic Room Cards, Chart.js Trends)
 */

import { getActiveRooms, getRoomColor } from '../state.js';
import { getLatestRoomSnapshot, avg, fmt, escHtml, daysBetween } from '../calc.js';

const targetBandPlugin = {
  id: 'targetBand',
  beforeDatasetsDraw(chart, _args, opts) {
    if (!opts || opts.min == null || opts.max == null) return;
    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales.y) return;
    const yTop = Math.max(chartArea.top, scales.y.getPixelForValue(opts.max));
    const yBot = Math.min(chartArea.bottom, scales.y.getPixelForValue(opts.min));
    if (yBot <= yTop) return;

    ctx.save();
    ctx.fillStyle = 'rgba(16, 185, 129, 0.11)';
    ctx.fillRect(chartArea.left, yTop, chartArea.right - chartArea.left, yBot - yTop);

    ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(chartArea.left, yTop);
    ctx.lineTo(chartArea.right, yTop);
    ctx.moveTo(chartArea.left, yBot);
    ctx.lineTo(chartArea.right, yBot);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.85)';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillText(opts.label || 'TARGET BAND', chartArea.left + 8, yTop + 13);
    ctx.restore();
  }
};

export function renderOverview(state, { onSwitchView, onGoToLoggerRoom }) {
  const activeRooms = getActiveRooms(state);
  const roomNames = activeRooms.map(r => r.name);

  if (!state.selectedRooms.size && roomNames.length) {
    state.selectedRooms = new Set(roomNames);
  } else {
    // Drop deleted room names from selection
    state.selectedRooms = new Set(Array.from(state.selectedRooms).filter(r => roomNames.includes(r)));
    if (!state.selectedRooms.size && roomNames.length) state.selectedRooms = new Set(roomNames);
  }

  const snapshots = activeRooms.map(r => getLatestRoomSnapshot(state, r.name));
  const totalRecords = state.env.length + state.plant.length;

  // Subtitle
  const allDates = state.env.map(e => e.date).concat(state.plant.map(p => p.date)).filter(Boolean).sort();
  const latestDate = allDates.length ? allDates[allDates.length - 1] : 'No logs yet';
  const subEl = document.getElementById('header-subtitle');
  if (subEl) {
    subEl.textContent = `${activeRooms.length} Zones · ${state.env.length} Env · ${state.plant.length} Cultivar Logs · Latest: ${latestDate}`;
  }

  // Alerts
  const alertList = [];
  snapshots.forEach(s => {
    if (!s.latestEnv) return;
    if (s.tempStatus === 'alert' || s.tempStatus === 'warn') {
      alertList.push({ room: s.room, metric: 'Temp', val: `${fmt(s.latestEnv.temp, 1)}°F`, target: `${s.tBand.temp[0]}–${s.tBand.temp[1]}°F`, severity: s.tempStatus, stage: s.tBand.label });
    }
    if (s.rhStatus === 'alert' || s.rhStatus === 'warn') {
      alertList.push({ room: s.room, metric: 'RH', val: `${fmt(s.latestEnv.rh, 1)}%`, target: `${s.tBand.rh[0]}–${s.tBand.rh[1]}%`, severity: s.rhStatus, stage: s.tBand.label });
    }
    if (s.vpdStatus === 'alert' || s.vpdStatus === 'warn') {
      alertList.push({ room: s.room, metric: 'VPD', val: `${fmt(s.latestEnv.vpd, 2)} kPa`, target: `${s.tBand.vpd[0].toFixed(2)}–${s.tBand.vpd[1].toFixed(2)} kPa`, severity: s.vpdStatus, stage: s.tBand.label });
    }
  });

  const inRangeCount = snapshots.filter(s => s.overall === 'ok').length;
  const withEnvCount = snapshots.filter(s => s.latestEnv).length;
  const facVpd = avg(snapshots.map(s => (s.latestEnv ? s.latestEnv.vpd : null)));
  const activeProdCycles = state.cycles.filter(c => c.isActive && c.roomType !== 'veg' && c.roomType !== 'propagation').length;

  document.getElementById('kpi-strip').innerHTML = [
    { label: 'Zones In-Band', val: `${inRangeCount} / ${snapshots.length}`, sub: withEnvCount ? `${withEnvCount} reporting climate` : 'Log climate to evaluate', color: inRangeCount === snapshots.length && snapshots.length ? 'text-emerald-400' : 'text-cyan-400' },
    { label: 'Active Alerts', val: String(alertList.length), sub: `${alertList.filter(a => a.severity === 'alert').length} critical · ${alertList.filter(a => a.severity === 'warn').length} watch`, color: alertList.length ? 'text-rose-400' : 'text-emerald-400' },
    { label: 'Facility Avg VPD', val: fmt(facVpd, 2, ' kPa'), sub: 'Latest active zones', color: 'text-cyan-400' },
    { label: 'Active Cycles', val: String(activeProdCycles), sub: `${state.cycles.length} total detected`, color: 'text-amber-400' },
    { label: 'Total Records', val: totalRecords.toLocaleString(), sub: state.sync.mode === 'sheets' ? 'Local + BYO Sheet' : 'Local-first storage', color: 'text-slate-100' }
  ].map(k => `
    <div class="telemetry-card rounded-xl p-3.5">
      <div class="text-[10px] font-mono uppercase tracking-wider text-slate-400">${k.label}</div>
      <div class="text-xl sm:text-2xl font-mono font-bold ${k.color} tabular-nums mt-0.5">${k.val}</div>
      <div class="text-[11px] text-slate-500 mt-0.5 truncate">${k.sub}</div>
    </div>
  `).join('');

  // Alerts banner
  const banner = document.getElementById('alerts-banner');
  if (alertList.length) {
    banner.classList.remove('hidden');
    document.getElementById('alerts-count-badge').textContent = String(alertList.length);
    document.getElementById('alerts-list').innerHTML = alertList.map(a => {
      const isCrit = a.severity === 'alert';
      const badgeCls = isCrit
        ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
        : 'bg-amber-500/15 text-amber-300 border-amber-500/40';
      return `
        <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-obsidian/80 border ${isCrit ? 'border-rose-500/35' : 'border-amber-500/35'}">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="font-mono font-bold text-xs text-white">${escHtml(a.room)}</span>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-mono border ${badgeCls}">${a.metric} ${a.val}</span>
            </div>
            <div class="text-[10px] text-slate-400 mt-0.5 truncate">Target (${escHtml(a.stage)}): <span class="font-mono text-slate-300">${a.target}</span></div>
          </div>
          <span class="text-[10px] font-mono uppercase font-bold ${isCrit ? 'text-rose-400' : 'text-amber-400'}">${isCrit ? 'OUT' : 'WATCH'}</span>
        </div>
      `;
    }).join('');
  } else {
    banner.classList.add('hidden');
  }

  // Blank workspace welcome CTA
  const emptyCta = document.getElementById('overview-empty-cta');
  if (emptyCta) {
    if (totalRecords === 0) {
      emptyCta.classList.remove('hidden');
      emptyCta.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="space-y-1">
            <h3 class="text-sm font-bold text-white">Your ${escHtml(state.facility.facilityName || 'GrowMetrics')} workspace is ready</h3>
            <p class="text-xs text-slate-400 max-w-2xl">Log your first environment reading or cultivar / variety multi-reading average to populate room cards, VPD alerts, trend charts, and automatic ${state.facility.defaultCycleWeeks || 9}-week cycle detection.</p>
          </div>
          <div class="flex flex-wrap gap-2 shrink-0">
            <button type="button" id="cta-start-logging" class="px-4 py-2 rounded-lg text-xs font-bold bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950">Log First Reading</button>
            <button type="button" id="cta-open-settings" class="px-3.5 py-2 rounded-lg text-xs font-semibold bg-surface text-slate-200 border border-borderc">Facility Settings</button>
          </div>
        </div>
      `;
      document.getElementById('cta-start-logging').addEventListener('click', () => onSwitchView('logger'));
      document.getElementById('cta-open-settings').addEventListener('click', () => onSwitchView('settings'));
    } else {
      emptyCta.classList.add('hidden');
    }
  }

  // Room Telemetry Cards
  const statusColorText = st => st === 'ok' ? 'text-emerald-400' : st === 'warn' ? 'text-amber-400' : st === 'alert' ? 'text-rose-400' : 'text-slate-500';
  document.getElementById('room-cards-grid').innerHTML = snapshots.map(s => {
    const isIsolated = state.selectedRooms.size === 1 && state.selectedRooms.has(s.room);
    const col = getRoomColor(state, s.room);
    const badgeHtml = s.overall === 'ok'
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/35">IN-BAND</span>'
      : s.overall === 'warn'
        ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">WATCH</span>'
        : s.overall === 'alert'
          ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-rose-500/15 text-rose-400 border border-rose-500/40 neon-glow-rose">ALERT</span>'
          : '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-800 text-slate-400">NO DATA</span>';

    const isContinuous = s.roomObj.type === 'veg' || s.roomObj.type === 'propagation';
    const wkNum = s.cycle ? s.cycle.weekNum : 0;
    const totalWks = s.totalWeeks || state.facility.defaultCycleWeeks || 9;
    const lateStart = Math.ceil((2 * totalWks) / 3) + 1;
    const progressHtml = isContinuous
      ? `<div class="text-[11px] font-mono text-emerald-400">Continuous ${s.roomObj.type === 'propagation' ? 'Propagation' : 'Veg'} · ${s.cycle ? s.cycle.spanDays : 0}d tracked</div>`
      : `<div class="space-y-1">
           <div class="flex items-center justify-between text-[11px] font-mono">
             <span class="text-slate-300 font-semibold">${s.cycle ? `Week ${wkNum} of ${totalWks}` : `0 / ${totalWks} wk cycle`}</span>
             <span class="text-slate-400">${escHtml(s.tBand.label.split(' ')[0])} ${escHtml(s.tBand.label.split(' ')[1] || '')}</span>
           </div>
           <div class="grid gap-1" style="grid-template-columns: repeat(${totalWks}, minmax(0, 1fr));">
             ${Array.from({ length: totalWks }, (_, i) => {
               const filled = i < wkNum;
               const cls = filled ? (wkNum >= lateStart ? 'week-seg-late' : 'week-seg-filled') : 'week-seg-empty';
               return `<div class="h-1.5 rounded-full ${cls}"></div>`;
             }).join('')}
           </div>
         </div>`;

    const deltaT = (s.latestEnv && s.latestEnv.temp != null && s.latestLst != null)
      ? (s.latestLst - s.latestEnv.temp)
      : null;

    const cultShow = s.perCultivarLatest.slice(0, 4);
    const extraCult = s.perCultivarLatest.length - cultShow.length;

    return `
      <div data-room-card="${escHtml(s.room)}" class="telemetry-card telemetry-card-interactive rounded-2xl p-4 cursor-pointer flex flex-col justify-between gap-3 ${isIsolated ? 'ring-2 ring-cyan-400/70' : ''}">
        <div class="space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-3 h-8 rounded-full shrink-0" style="background:${col}"></span>
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <h3 class="text-base font-bold text-white truncate">${escHtml(s.room)}</h3>
                  ${s.cycle ? `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface text-slate-300 border border-borderc shrink-0">${escHtml(s.cycle.id)}</span>` : ''}
                </div>
                <div class="text-[11px] font-mono text-slate-500">
                  ${s.latestEnv ? `${escHtml(s.latestEnv.date)} · ${escHtml(s.latestEnv.time || '')}` : 'No climate log yet'}
                </div>
              </div>
            </div>
            ${badgeHtml}
          </div>

          ${progressHtml}

          <div class="grid grid-cols-3 gap-2">
            <div class="bg-obsidian/90 rounded-xl p-2.5 border border-borderc/80">
              <div class="text-[10px] font-mono uppercase text-slate-400">Temp</div>
              <div class="text-lg font-mono font-bold tabular-nums ${statusColorText(s.tempStatus)}">${fmt(s.latestEnv && s.latestEnv.temp, 1, '°')}</div>
              <div class="text-[10px] font-mono text-slate-500">${s.tBand.temp[0]}–${s.tBand.temp[1]}°F</div>
            </div>
            <div class="bg-obsidian/90 rounded-xl p-2.5 border border-borderc/80">
              <div class="text-[10px] font-mono uppercase text-slate-400">RH</div>
              <div class="text-lg font-mono font-bold tabular-nums ${statusColorText(s.rhStatus)}">${fmt(s.latestEnv && s.latestEnv.rh, 1, '%')}</div>
              <div class="text-[10px] font-mono text-slate-500">${s.tBand.rh[0]}–${s.tBand.rh[1]}%</div>
            </div>
            <div class="bg-obsidian/90 rounded-xl p-2.5 border border-borderc/80">
              <div class="text-[10px] font-mono uppercase text-slate-400">VPD</div>
              <div class="text-lg font-mono font-bold tabular-nums ${statusColorText(s.vpdStatus)}">${fmt(s.latestEnv && s.latestEnv.vpd, 2)}</div>
              <div class="text-[10px] font-mono text-slate-500">${s.tBand.vpd[0].toFixed(2)}–${s.tBand.vpd[1].toFixed(2)}</div>
            </div>
          </div>

          <div class="grid grid-cols-3 gap-2 text-xs font-mono">
            <div class="px-2.5 py-1.5 rounded-lg bg-surface/60 border border-borderc/60">
              <div class="text-[10px] text-slate-400">Leaf Temp</div>
              <div class="font-semibold text-violet-300 tabular-nums">${fmt(s.latestLst, 1, '°F')}</div>
              <div class="text-[10px] text-slate-500">${deltaT !== null ? (deltaT >= 0 ? '+' : '') + deltaT.toFixed(1) + '° ΔT' : '—'}</div>
            </div>
            <div class="px-2.5 py-1.5 rounded-lg bg-surface/60 border border-borderc/60">
              <div class="text-[10px] text-slate-400">Room Avg EC/WC</div>
              <div class="font-semibold text-cyan-300 tabular-nums">${fmt(s.latestEc, 2)} / ${fmt(s.latestWc, 0, '%')}</div>
              <div class="text-[10px] text-slate-500">${s.perCultivarLatest.length ? `${s.perCultivarLatest.length} cultivar${s.perCultivarLatest.length > 1 ? 's' : ''}` : 'No rootzone'}</div>
            </div>
            <div class="px-2.5 py-1.5 rounded-lg bg-surface/60 border border-borderc/60">
              <div class="text-[10px] text-slate-400">Height</div>
              <div class="font-semibold text-emerald-300 tabular-nums">${s.cycle && s.cycle.latestHeight != null ? fmt(s.cycle.latestHeight, 1, '"') : '—'}</div>
              <div class="text-[10px] text-slate-500">${s.cycle && s.cycle.stretchRate != null ? fmt(s.cycle.stretchRate, 1, '"/wk') : 'No stretch'}</div>
            </div>
          </div>
        </div>

        <div class="pt-2 border-t border-borderc/60 flex items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1 min-w-0">
            ${cultShow.length
              ? cultShow.map(c => `<span class="px-2 py-0.5 rounded-md text-[10px] font-medium bg-surface text-slate-300 border border-borderc/80 truncate max-w-[140px]" title="EC ${fmt(c.ec, 2)} · WC ${fmt(c.wc, 1, '%')} · ${c.sampleCount} samples">${escHtml(c.strain)} <span class="text-cyan-400 font-mono">${fmt(c.ec, 1)}</span></span>`).join('')
              : `<span class="text-[10px] text-slate-500 font-mono">No cultivars logged yet</span>`}
            ${extraCult > 0 ? `<span class="px-1.5 py-0.5 rounded-md text-[10px] font-mono text-cyan-400 bg-cyan-500/10">+${extraCult}</span>` : ''}
          </div>
          <button type="button" data-quick-log-room="${escHtml(s.room)}" class="px-2 py-1 rounded-md text-[10px] font-mono font-semibold text-cyan-300 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 shrink-0">+ Log</button>
        </div>
      </div>
    `;
  }).join('') || `<div class="col-span-full telemetry-card rounded-2xl p-8 text-center text-xs text-slate-400">No grow rooms configured yet. Open Settings to add rooms.</div>`;

  document.querySelectorAll('[data-quick-log-room]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (onGoToLoggerRoom) onGoToLoggerRoom(btn.getAttribute('data-quick-log-room'));
    });
  });

  document.querySelectorAll('[data-room-card]').forEach(el => {
    el.addEventListener('click', () => {
      const rm = el.getAttribute('data-room-card');
      if (state.selectedRooms.size === 1 && state.selectedRooms.has(rm)) {
        state.selectedRooms = new Set(roomNames);
      } else {
        state.selectedRooms = new Set([rm]);
      }
      renderOverview(state, { onSwitchView, onGoToLoggerRoom });
    });
  });

  renderRoomFilterChips(state, roomNames, () => renderOverview(state, { onSwitchView, onGoToLoggerRoom }));
  renderMainChart(state);
}

function renderRoomFilterChips(state, roomNames, onChange) {
  const container = document.getElementById('room-filter-chips');
  if (!container) return;
  const allSelected = roomNames.length > 0 && roomNames.every(r => state.selectedRooms.has(r));
  let html = `<button data-chip="ALL" class="px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition ${allSelected ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50' : 'bg-obsidian text-slate-400 border-borderc hover:text-white'}">ALL</button>`;
  html += roomNames.map(r => {
    const active = state.selectedRooms.has(r);
    const col = getRoomColor(state, r);
    return `<button data-chip="${escHtml(r)}" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition ${active ? 'bg-surface text-white border-slate-500' : 'bg-obsidian text-slate-500 border-borderc opacity-60 hover:opacity-100'}">
      <span class="w-2 h-2 rounded-full" style="background:${col}"></span>${escHtml(r)}
    </button>`;
  }).join('');
  container.innerHTML = html;

  container.querySelectorAll('[data-chip]').forEach(btn => {
    btn.addEventListener('click', () => {
      const rm = btn.getAttribute('data-chip');
      if (rm === 'ALL') {
        state.selectedRooms = new Set(roomNames);
      } else {
        if (state.selectedRooms.has(rm) && state.selectedRooms.size > 1) state.selectedRooms.delete(rm);
        else state.selectedRooms.add(rm);
      }
      onChange();
    });
  });
}

export function renderMainChart(state) {
  document.querySelectorAll('.metric-btn').forEach(b => {
    const act = b.getAttribute('data-metric') === state.activeMetric;
    b.className = `metric-btn px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${act ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/50' : 'border-borderc bg-obsidian text-slate-400 hover:text-white'}`;
  });
  document.querySelectorAll('.range-btn').forEach(b => {
    const act = b.getAttribute('data-range') === state.dateRange;
    b.className = `range-btn px-2.5 py-1 rounded-md text-[11px] font-mono font-medium transition ${act ? 'bg-surface text-cyan-300' : 'text-slate-400 hover:text-white'}`;
  });

  const metric = state.activeMetric;
  const isEnvMetric = ['temp', 'rh', 'vpd'].includes(metric);
  const allSource = isEnvMetric ? state.env : state.plant;

  const datesAvail = allSource.map(r => r.date).filter(Boolean).sort();
  const maxDate = datesAvail.length ? datesAvail[datesAvail.length - 1] : new Date().toISOString().slice(0, 10);

  let cutoffDate = '1900-01-01';
  if (state.dateRange !== 'all') {
    const dObj = new Date(maxDate + 'T00:00:00');
    dObj.setDate(dObj.getDate() - parseInt(state.dateRange, 10));
    cutoffDate = dObj.toISOString().slice(0, 10);
  }

  const rooms = Array.from(state.selectedRooms);
  const dateSet = new Set();
  const roomDaily = {};
  rooms.forEach(r => roomDaily[r] = {});

  if (isEnvMetric) {
    state.env.forEach(e => {
      if (!state.selectedRooms.has(e.room) || e.date < cutoffDate) return;
      const val = e[metric];
      if (val === null || val === undefined || !Number.isFinite(Number(val))) return;
      dateSet.add(e.date);
      if (!roomDaily[e.room][e.date]) roomDaily[e.room][e.date] = [];
      roomDaily[e.room][e.date].push(Number(val));
    });
  } else if (metric === 'stretch') {
    rooms.forEach(rm => {
      const hRows = state.plant.filter(p => p.room === rm && p.height != null && p.date >= cutoffDate);
      const byD = {};
      hRows.forEach(p => { if (!byD[p.date]) byD[p.date] = []; byD[p.date].push(Number(p.height)); });
      const hDates = Object.keys(byD).sort();
      for (let i = 1; i < hDates.length; i++) {
        const dPrev = hDates[i - 1];
        const dCur = hDates[i];
        const span = Math.max(1, daysBetween(dPrev, dCur));
        const rate = ((avg(byD[dCur]) - avg(byD[dPrev])) / span) * 7;
        dateSet.add(dCur);
        roomDaily[rm][dCur] = [Math.round(rate * 100) / 100];
      }
    });
  } else {
    state.plant.forEach(p => {
      if (!state.selectedRooms.has(p.room) || p.date < cutoffDate) return;
      const val = p[metric];
      if (val === null || val === undefined || !Number.isFinite(Number(val))) return;
      dateSet.add(p.date);
      if (!roomDaily[p.room][p.date]) roomDaily[p.room][p.date] = [];
      roomDaily[p.room][p.date].push(Number(val));
    });
  }

  const labels = Array.from(dateSet).sort();
  const emptyNote = document.getElementById('chart-empty-note');
  if (!labels.length) {
    emptyNote.classList.remove('hidden');
    emptyNote.textContent = 'No data points yet for the selected rooms and date range. Log readings in Daily Logger to plot trends.';
  } else {
    emptyNote.classList.add('hidden');
  }

  const datasets = rooms.map(rm => {
    const col = getRoomColor(state, rm);
    const data = labels.map(d => {
      const vals = roomDaily[rm][d];
      if (!vals || !vals.length) return null;
      return Math.round(avg(vals) * 100) / 100;
    });
    return {
      label: rm,
      data,
      borderColor: col,
      backgroundColor: col + '26',
      borderWidth: 2,
      pointRadius: labels.length > 45 ? 1.5 : 3.5,
      pointHoverRadius: 6,
      tension: 0.25,
      spanGaps: true
    };
  });

  let bandOpt = null;
  if (isEnvMetric && state.bandStage !== 'off') {
    let stageKey = state.bandStage;
    if (stageKey === 'auto') {
      stageKey = rooms.length === 1 ? getLatestRoomSnapshot(state, rooms[0]).stageKey : 'mid';
    }
    const tb = state.targets[stageKey];
    if (tb && tb[metric]) {
      const unit = metric === 'temp' ? '°F' : metric === 'rh' ? '%' : ' kPa';
      bandOpt = {
        min: tb[metric][0],
        max: tb[metric][1],
        label: `${tb.label.toUpperCase()} TARGET (${tb[metric][0]}–${tb[metric][1]}${unit})`
      };
    }
  }

  const metricMeta = {
    vpd: { label: 'VPD (kPa)', unit: ' kPa' },
    temp: { label: 'Room Temp (°F)', unit: '°F' },
    rh: { label: 'Relative Humidity (%)', unit: '%' },
    lst: { label: 'Leaf Surface Temp (°F)', unit: '°F' },
    ec: { label: 'Average Substrate EC (mS/cm)', unit: ' mS' },
    wc: { label: 'Average Water Content (%)', unit: '%' },
    height: { label: 'Plant Height (inches)', unit: '"' },
    stretch: { label: 'Stretch Rate (inches/week)', unit: '"/wk' }
  }[metric];

  document.getElementById('chart-subtitle').textContent =
    `${metricMeta.label} · ${labels.length} date${labels.length === 1 ? '' : 's'}${labels.length ? ` (${labels[0]} to ${labels[labels.length - 1]})` : ''}`;

  const mainCanvas = document.getElementById('main-trend-chart');
  if (!mainCanvas) return;

  // Offline Chart.js guard
  if (typeof Chart === 'undefined') {
    if (mainCanvas.parentElement && !mainCanvas.parentElement.querySelector('.chart-offline-note')) {
      const note = document.createElement('div');
      note.className = 'chart-offline-note absolute inset-0 flex items-center justify-center text-xs font-mono text-slate-400 text-center px-4';
      note.textContent = 'Chart library offline — connect to the internet to render trend curves. All telemetry cards, averages, and logging work offline.';
      mainCanvas.parentElement.appendChild(note);
    }
    return;
  }

  const ctx = mainCanvas.getContext('2d');
  if (state.mainChart) state.mainChart.destroy();
  state.mainChart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    plugins: [targetBandPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        targetBand: bandOpt || {},
        legend: {
          position: 'top',
          labels: { color: '#cbd5e1', font: { family: 'JetBrains Mono', size: 11 }, boxWidth: 12, padding: 14 }
        },
        tooltip: {
          backgroundColor: '#0d1420',
          borderColor: '#2a3b59',
          borderWidth: 1,
          titleColor: '#f8fafc',
          bodyColor: '#cbd5e1',
          callbacks: {
            label: c => `${c.dataset.label}: ${c.parsed.y != null ? c.parsed.y + metricMeta.unit : '—'}`
          }
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(29, 42, 64, 0.5)' },
          ticks: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 10 }, maxTicksLimit: 12 }
        },
        y: {
          grid: { color: 'rgba(29, 42, 64, 0.6)' },
          ticks: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 10 } },
          title: { display: true, text: metricMeta.label, color: '#64748b', font: { size: 11 } }
        }
      }
    }
  });
}
