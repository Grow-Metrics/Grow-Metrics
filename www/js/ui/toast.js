/**
 * GrowMetrics — Toast Notification Helper
 */

let _toastTimer = null;

export function showToast(msg, type = 'ok') {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  const toneCls = type === 'error'
    ? 'border-rose-500/60 text-rose-200 bg-[#1a0d14]'
    : type === 'warn'
      ? 'border-amber-500/60 text-amber-200 bg-[#18130a]'
      : 'border-emerald-500/50 text-emerald-200 bg-panel';
  el.className = `fixed bottom-5 right-5 z-[80] px-4 py-2.5 rounded-xl border text-xs font-medium shadow-2xl ${toneCls}`;
  el.classList.remove('hidden');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}
