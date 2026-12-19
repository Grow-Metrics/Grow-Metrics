/**
 * GrowMetrics — Facility Changes & Experiments Log (Dynamic Rooms + Clean CEA Templates)
 */

import { getActiveRooms } from '../state.js';
import { saveChanges } from '../storage.js';
import { escHtml } from '../calc.js';
import { showToast } from '../ui/toast.js';

export function populateChangeRoomSelects(state) {
  const rooms = getActiveRooms(state);
  const formSel = document.getElementById('chg-room');
  const filterSel = document.getElementById('chg-filter-room');
  if (formSel) {
    const prev = formSel.value || 'All Rooms';
    formSel.innerHTML = `<option value="All Rooms">All Rooms</option>` +
      rooms.map(r => `<option value="${escHtml(r.name)}">${escHtml(r.name)}</option>`).join('');
    formSel.value = prev === 'All Rooms' || rooms.some(r => r.name === prev) ? prev : 'All Rooms';
  }
  if (filterSel) {
    const prev = filterSel.value || 'ALL';
    filterSel.innerHTML = `<option value="ALL">All Zones</option><option value="All Rooms">Facility-Wide</option>` +
      rooms.map(r => `<option value="${escHtml(r.name)}">${escHtml(r.name)}</option>`).join('');
    filterSel.value = prev;
  }
}

export function renderChanges(state) {
  populateChangeRoomSelects(state);

  const rf = document.getElementById('chg-filter-room').value;
  const cf = document.getElementById('chg-filter-cat').value;
  const sf = document.getElementById('chg-filter-status').value;
  const q = (document.getElementById('chg-search').value || '').trim().toLowerCase();

  const items = state.changes
    .filter(item =>
      (rf === 'ALL' || item.room === rf) &&
      (cf === 'ALL' || item.category === cf) &&
      (sf === 'ALL' || item.status === sf) &&
      (!q || item.title.toLowerCase().includes(q) || (item.details || '').toLowerCase().includes(q))
    )
    .slice()
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

  const statusStyles = {
    Active:    'bg-emerald-500/15 text-emerald-400 border-emerald-500/40',
    Testing:   'bg-amber-500/15 text-amber-300 border-amber-500/40',
    Idea:      'bg-violet-500/15 text-violet-300 border-violet-500/40',
    Completed: 'bg-slate-700/40 text-slate-300 border-slate-600'
  };

  const listEl = document.getElementById('changes-list');
  if (!items.length) {
    listEl.innerHTML = `
      <div class="p-8 rounded-xl bg-obsidian/70 border border-dashed border-borderc text-center space-y-2">
        <div class="text-sm font-semibold text-slate-300">No changes or experiments logged yet</div>
        <p class="text-xs text-slate-500 max-w-md mx-auto">Track HVAC/VPD setpoint changes, fertigation adjustments, IPM schedules, or lighting trials across your grow zones.</p>
      </div>`;
    return;
  }

  listEl.innerHTML = items.map(item => `
    <div class="p-3.5 rounded-xl bg-obsidian/85 border border-borderc flex flex-col sm:flex-row sm:items-start justify-between gap-3">
      <div class="space-y-1.5 min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-surface text-white border border-borderc">${escHtml(item.room)}</span>
          <span class="px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-500/10 text-cyan-300 border border-cyan-500/30">${escHtml(item.category)}</span>
          <button type="button" data-cycle-status="${escHtml(item.id)}" title="Click to advance status" class="px-2 py-0.5 rounded text-[10px] font-mono font-semibold border cursor-pointer ${statusStyles[item.status] || statusStyles.Idea}">${escHtml(item.status)}</button>
          <span class="text-[10px] font-mono text-slate-500">${escHtml((item.timestamp || '').replace('T', ' ').slice(0, 16))}</span>
        </div>
        <h3 class="text-sm font-semibold text-white">${escHtml(item.title)}</h3>
        ${item.details ? `<p class="text-xs text-slate-400 leading-relaxed whitespace-pre-wrap">${escHtml(item.details)}</p>` : ''}
      </div>
      <div class="flex items-center gap-2 shrink-0 text-[11px] font-mono">
        <button type="button" data-edit-chg="${escHtml(item.id)}" class="text-cyan-400 hover:text-cyan-300">Edit</button>
        <button type="button" data-del-chg="${escHtml(item.id)}" class="text-rose-400 hover:text-rose-300">Delete</button>
      </div>
    </div>
  `).join('');

  const statusOrder = ['Idea', 'Testing', 'Active', 'Completed'];
  listEl.querySelectorAll('[data-cycle-status]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = state.changes.find(x => x.id === btn.getAttribute('data-cycle-status'));
      if (!item) return;
      item.status = statusOrder[(statusOrder.indexOf(item.status) + 1) % statusOrder.length];
      item.updatedAt = new Date().toISOString();
      saveChanges(state);
      renderChanges(state);
      showToast(`Status updated to ${item.status}`);
    });
  });

  listEl.querySelectorAll('[data-edit-chg]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = state.changes.find(x => x.id === btn.getAttribute('data-edit-chg'));
      if (!item) return;
      document.getElementById('chg-edit-id').value = item.id;
      document.getElementById('chg-room').value = item.room;
      document.getElementById('chg-category').value = item.category;
      document.getElementById('chg-status').value = item.status;
      document.getElementById('chg-title').value = item.title;
      document.getElementById('chg-details').value = item.details || '';
      document.getElementById('chg-submit-btn').textContent = 'Update Entry';
      document.getElementById('chg-cancel-btn').classList.remove('hidden');
    });
  });

  listEl.querySelectorAll('[data-del-chg]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-del-chg');
      state.changes = state.changes.filter(x => x.id !== id);
      saveChanges(state);
      renderChanges(state);
      showToast('Change entry removed');
    });
  });
}
