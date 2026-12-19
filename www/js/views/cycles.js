/**
 * GrowMetrics — Auto-Detected N-Week Cycle History & Side-by-Side Comparison View
 */

import { getRoomColor } from '../state.js';
import { fmt, escHtml } from '../calc.js';
import { showToast } from '../ui/toast.js';

export function renderCyclesView(state) {
  const roomSel = document.getElementById('cycle-filter-room');
  const prevRoom = roomSel.value || 'ALL';
  const rooms = Array.from(new Set(state.cycles.map(c => c.room)));
  roomSel.innerHTML = `<option value="ALL">All Zones (${state.cycles.length} cycle${state.cycles.length === 1 ? '' : 's'})</option>` +
    rooms.map(r => `<option value="${escHtml(r)}">${escHtml(r)}</option>`).join('');
  roomSel.value = rooms.includes(prevRoom) ? prevRoom : 'ALL';

  const titleEl = document.getElementById('cycles-heading-weeks');
  if (titleEl) {
    titleEl.textContent = `Auto-Detected Production Cycles (${state.facility.defaultCycleWeeks || 9}-Week Default)`;
  }

  const q = (document.getElementById('cycle-search-cultivar').value || '').trim().toLowerCase();
  const filtered = state.cycles
    .filter(c =>
      (roomSel.value === 'ALL' || c.room === roomSel.value) &&
      (!q || c.strains.some(s => s.toLowerCase().includes(q)) || c.id.toLowerCase().includes(q))
    )
    .slice()
    .sort((a, b) => b.end.localeCompare(a.end));

  // Keep valid comparison IDs
  state.compareCycleIds = state.compareCycleIds.filter(id => state.cycles.some(c => c.id === id));
  if (!state.compareCycleIds.length && state.cycles.length) {
    state.compareCycleIds = state.cycles
      .filter(c => c.isActive && c.roomType !== 'veg' && c.roomType !== 'propagation')
      .slice(0, 4)
      .map(c => c.id);
    if (!state.compareCycleIds.length) {
      state.compareCycleIds = state.cycles.slice(0, 4).map(c => c.id);
    }
  }

  const tbody = document.getElementById('cycles-table-body');
  tbody.innerHTML = filtered.map(c => {
    const checked = state.compareCycleIds.includes(c.id);
    const col = getRoomColor(state, c.room);
    const isCont = c.roomType === 'veg' || c.roomType === 'propagation';
    return `
      <tr class="hover:bg-surface/40 transition">
        <td class="py-2.5 px-2">
          <input type="checkbox" data-cmp-id="${escHtml(c.id)}" ${checked ? 'checked' : ''} class="rounded bg-obsidian border-borderc text-cyan-500 cursor-pointer" />
        </td>
        <td class="py-2.5 px-2 whitespace-nowrap">
          <div class="flex items-center gap-1.5">
            <span class="w-2 h-2 rounded-full" style="background:${col}"></span>
            <span class="font-mono font-bold text-white">${escHtml(c.id)}</span>
            ${c.isActive ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">ACTIVE</span>' : ''}
          </div>
        </td>
        <td class="py-2.5 px-2 max-w-[260px]">
          <div class="flex flex-wrap gap-1">
            ${c.cultivarStats.slice(0, 4).map(cs => `<span class="px-1.5 py-0.5 rounded text-[10px] bg-obsidian text-slate-300 border border-borderc/80" title="EC ${fmt(cs.avgEc, 2)} · WC ${fmt(cs.avgWc, 1, '%')}">${escHtml(cs.strain)}</span>`).join('')}
            ${c.cultivarStats.length > 4 ? `<span class="text-[10px] font-mono text-cyan-400">+${c.cultivarStats.length - 4}</span>` : ''}
          </div>
        </td>
        <td class="py-2.5 px-2 font-mono text-slate-300 whitespace-nowrap">${escHtml(c.start)} → ${escHtml(c.end)}</td>
        <td class="py-2.5 px-2 font-mono whitespace-nowrap">
          ${isCont ? `<span class="text-emerald-400">Continuous (${c.spanDays}d)</span>` : `<span class="text-white font-semibold">Wk ${c.weekNum}/${c.totalWeeks}</span> <span class="text-slate-500">(${c.spanDays}d)</span>`}
        </td>
        <td class="py-2.5 px-2 text-right font-mono text-slate-200">${fmt(c.avgTemp, 1, '°F')}</td>
        <td class="py-2.5 px-2 text-right font-mono text-slate-200">${fmt(c.avgRh, 1, '%')}</td>
        <td class="py-2.5 px-2 text-right font-mono text-cyan-400 font-semibold">${fmt(c.avgVpd, 2)}</td>
        <td class="py-2.5 px-2 text-right font-mono text-violet-300">${fmt(c.avgLst, 1, '°F')}</td>
        <td class="py-2.5 px-2 text-right font-mono text-slate-300">${fmt(c.avgEc, 2)} / ${fmt(c.avgWc, 0, '%')}</td>
        <td class="py-2.5 px-2 text-right font-mono text-emerald-300">${c.latestHeight != null ? fmt(c.latestHeight, 1, '"') : '—'}${c.stretchRate != null ? ' (' + fmt(c.stretchRate, 1, '"/wk') + ')' : ''}</td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="11" class="py-8 text-center text-slate-500">No production cycles detected yet. Save cultivar / variety readings in Daily Logger to track cycles automatically.</td></tr>`;

  tbody.querySelectorAll('[data-cmp-id]').forEach(cb => {
    cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-cmp-id');
      if (cb.checked) {
        if (state.compareCycleIds.length >= 4) {
          cb.checked = false;
          showToast('Select up to 4 cycles to compare', 'warn');
          return;
        }
        state.compareCycleIds.push(id);
      } else {
        state.compareCycleIds = state.compareCycleIds.filter(x => x !== id);
      }
      renderCycleComparison(state);
    });
  });

  renderCycleComparison(state);
}

export function renderCycleComparison(state) {
  document.querySelectorAll('.cmpmode-btn').forEach(b => {
    const act = b.getAttribute('data-cmpmode') === state.compareMode;
    b.className = `cmpmode-btn px-2.5 py-1 rounded-md text-xs font-semibold transition ${act ? 'text-cyan-400 bg-surface' : 'text-slate-400 hover:text-white'}`;
  });

  const selected = state.compareCycleIds.map(id => state.cycles.find(c => c.id === id)).filter(Boolean);
  const cardsEl = document.getElementById('compare-cards');

  if (!selected.length) {
    cardsEl.innerHTML = `<div class="col-span-full text-center py-4 text-xs text-slate-400 font-mono">Check 1–4 cycles in the table below to compare metrics side-by-side.</div>`;
    if (state.compareChart) { state.compareChart.destroy(); state.compareChart = null; }
    return;
  }

  cardsEl.innerHTML = selected.map(c => `
    <div class="p-3 rounded-xl bg-obsidian border border-borderc space-y-1.5">
      <div class="flex items-center justify-between">
        <span class="font-mono font-bold text-sm text-white">${escHtml(c.id)}</span>
        <span class="text-[10px] font-mono text-slate-400">${c.roomType === 'veg' || c.roomType === 'propagation' ? 'Continuous' : `Wk ${c.weekNum}/${c.totalWeeks}`}</span>
      </div>
      <div class="text-[11px] text-emerald-300 truncate">${escHtml(c.strains.join(', '))}</div>
      <div class="grid grid-cols-3 gap-1 pt-1 text-[11px] font-mono">
        <div><span class="text-slate-500 block text-[9px]">TEMP</span>${fmt(c.avgTemp, 1, '°')}</div>
        <div><span class="text-slate-500 block text-[9px]">RH</span>${fmt(c.avgRh, 1, '%')}</div>
        <div><span class="text-slate-500 block text-[9px]">VPD</span><span class="text-cyan-400">${fmt(c.avgVpd, 2)}</span></div>
      </div>
      <div class="grid grid-cols-3 gap-1 text-[11px] font-mono">
        <div><span class="text-slate-500 block text-[9px]">LST</span>${fmt(c.avgLst, 1, '°')}</div>
        <div><span class="text-slate-500 block text-[9px]">EC</span>${fmt(c.avgEc, 2)}</div>
        <div><span class="text-slate-500 block text-[9px]">WC%</span>${fmt(c.avgWc, 0, '%')}</div>
      </div>
    </div>
  `).join('');

  const canvas = document.getElementById('cycle-compare-chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const ctx = canvas.getContext('2d');
  if (state.compareChart) state.compareChart.destroy();

  const labels = selected.map(c => `${c.id} (${c.strains[0] || c.room})`);
  const datasets = state.compareMode === 'climate'
    ? [
        { label: 'Avg Temp (°F)', data: selected.map(c => c.avgTemp), backgroundColor: '#f59e0b' },
        { label: 'Avg RH (%)',    data: selected.map(c => c.avgRh),   backgroundColor: '#06b6d4' },
        { label: 'Avg LST (°F)',  data: selected.map(c => c.avgLst),  backgroundColor: '#a855f7' },
        { label: 'VPD × 50',      data: selected.map(c => c.avgVpd != null ? +(c.avgVpd * 50).toFixed(1) : null), backgroundColor: '#10b981' }
      ]
    : [
        { label: 'Avg EC (mS/cm × 10)', data: selected.map(c => c.avgEc != null ? +(c.avgEc * 10).toFixed(1) : null), backgroundColor: '#06b6d4' },
        { label: 'Avg WC (%)',          data: selected.map(c => c.avgWc), backgroundColor: '#10b981' }
      ];

  state.compareChart = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#cbd5e1', font: { family: 'JetBrains Mono', size: 11 } } },
        tooltip: {
          backgroundColor: '#0d1420',
          borderColor: '#2a3b59',
          borderWidth: 1,
          callbacks: {
            label: c => {
              const lbl = c.dataset.label;
              const v = c.parsed.y;
              if (v == null) return `${lbl}: —`;
              if (lbl === 'VPD × 50') return `Avg VPD: ${(v / 50).toFixed(2)} kPa`;
              if (lbl.includes('EC')) return `Avg EC: ${(v / 10).toFixed(2)} mS/cm`;
              return `${lbl}: ${v}`;
            }
          }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: '#cbd5e1', font: { family: 'JetBrains Mono', size: 10 } } },
        y: { grid: { color: 'rgba(29, 42, 64, 0.5)' }, ticks: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 10 } } }
      }
    }
  });
}
