/**
 * GrowMetrics — Confirmation Modal & Toast Helpers
 */

let _modalCallback = null;

export function openConfirmModal(title, body, onConfirm, confirmLabel = 'Confirm') {
  const modal = document.getElementById('confirm-modal');
  if (!modal) return;
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').textContent = body;
  const btn = document.getElementById('modal-confirm-btn');
  if (btn) btn.textContent = confirmLabel;
  _modalCallback = onConfirm;
  modal.classList.remove('hidden');
}

export function closeConfirmModal() {
  const modal = document.getElementById('confirm-modal');
  if (modal) modal.classList.add('hidden');
  _modalCallback = null;
}

export function bindConfirmModal() {
  const cancelBtn = document.getElementById('modal-cancel-btn');
  const confirmBtn = document.getElementById('modal-confirm-btn');
  if (cancelBtn) cancelBtn.addEventListener('click', closeConfirmModal);
  if (confirmBtn) {
    confirmBtn.addEventListener('click', () => {
      const cb = _modalCallback;
      closeConfirmModal();
      if (cb) cb();
    });
  }
}
