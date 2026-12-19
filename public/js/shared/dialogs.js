/**
 * Diálogos modales y toasts no bloqueantes (100% offline).
 */
(function (global) {
  'use strict';

  let activeModal = null;
  let toastContainer = null;

  function ensureToastContainer() {
    if (!toastContainer || !document.body.contains(toastContainer)) {
      toastContainer = document.createElement('div');
      toastContainer.className = 'toastStack';
      document.body.appendChild(toastContainer);
    }
    return toastContainer;
  }

  function showToast(message, type = 'info', duration = 2400) {
    const stack = ensureToastContainer();
    const icons = { success: '✅', warning: '⚠️', error: '❌', info: 'ℹ️' };
    const item = document.createElement('div');
    item.className = `toastItem ${type}`;
    item.innerHTML = `<span>${icons[type] || 'ℹ️'}</span><span></span>`;
    item.lastChild.textContent = String(message || '');
    stack.appendChild(item);

    const remove = () => {
      if (!item.parentNode) return;
      item.classList.add('hiding');
      setTimeout(() => { if (item.parentNode) item.parentNode.removeChild(item); }, 210);
    };
    item.addEventListener('click', remove);
    setTimeout(remove, duration);
  }

  function closeModal() {
    if (activeModal && activeModal.parentNode) {
      activeModal.parentNode.removeChild(activeModal);
    }
    activeModal = null;
  }

  function openModal(opts = {}) {
    closeModal();
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'offdlg-overlay';
      const box = document.createElement('div');
      box.className = 'offdlg-box ' + (opts.boxClass || '');

      if (opts.title) {
        const h = document.createElement('h2');
        h.textContent = opts.title;
        box.appendChild(h);
      }

      if (opts.html) {
        const div = document.createElement('div');
        div.innerHTML = opts.html;
        box.appendChild(div);
      } else if (opts.text) {
        const p = document.createElement('div');
        p.className = 'offdlg-msg';
        p.textContent = opts.text;
        box.appendChild(p);
      }

      let inputEl = null;
      if (opts.input) {
        inputEl = document.createElement('input');
        inputEl.className = 'offdlg-input';
        inputEl.type = opts.input;
        inputEl.value = opts.inputValue != null ? String(opts.inputValue) : '';
        if (opts.placeholder) inputEl.placeholder = opts.placeholder;
        if (opts.min != null) inputEl.min = String(opts.min);
        box.appendChild(inputEl);
      }

      const errEl = document.createElement('div');
      errEl.className = 'offdlg-error';
      box.appendChild(errEl);

      const btnRow = document.createElement('div');
      btnRow.className = 'offdlg-buttons';

      const finish = (res) => {
        if (activeModal !== overlay) return;
        closeModal();
        resolve(res);
      };

      if (opts.showCancel) {
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn bGray';
        cancelBtn.textContent = opts.cancelText || 'Cancelar';
        cancelBtn.onclick = () => finish({ isConfirmed: false, value: null });
        btnRow.appendChild(cancelBtn);
      }

      if (opts.showConfirm !== false) {
        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.className = 'btn ' + (opts.confirmClass || 'bGold');
        okBtn.textContent = opts.confirmText || 'Aceptar';
        okBtn.onclick = () => {
          errEl.textContent = '';
          let value = inputEl ? inputEl.value : true;
          if (typeof opts.validate === 'function') {
            const msg = opts.validate(value);
            if (msg) {
              errEl.textContent = msg;
              return;
            }
          }
          if (typeof opts.onConfirm === 'function') {
            try {
              const out = opts.onConfirm(errEl);
              if (out === false) return;
              value = out;
            } catch (e) {
              errEl.textContent = e.message || 'Revisa los datos.';
              return;
            }
          }
          finish({ isConfirmed: true, value });
        };
        btnRow.appendChild(okBtn);
      }

      box.appendChild(btnRow);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      activeModal = overlay;

      if (typeof opts.didOpen === 'function') opts.didOpen(box);
      else if (inputEl) inputEl.focus();

      if (opts.allowOutsideClick !== false && !opts.showCancel) {
        overlay.addEventListener('click', (e) => {
          if (e.target === overlay) finish({ isConfirmed: false, value: null });
        });
      }
    });
  }

  function showAlert(text, title = '100 Adventistas Dijeron', confirmText = 'Entendido') {
    return openModal({ title, text, confirmText, showCancel: false });
  }

  async function showConfirm(text, title = 'Confirmar', confirmText = 'Sí, continuar', cancelText = 'Cancelar') {
    const res = await openModal({ title, text, confirmText, cancelText, showCancel: true, allowOutsideClick: false });
    return !!res.isConfirmed;
  }

  async function showPromptNumber(title, text, defaultValue = '') {
    const res = await openModal({
      title,
      text,
      input: 'number',
      inputValue: defaultValue,
      min: 1,
      showCancel: true,
      confirmText: 'Agregar',
      confirmClass: 'bGreen',
      validate: (v) => (!v || parseInt(v, 10) <= 0 ? 'Ingresa una cantidad mayor a 0.' : '')
    });
    return res.isConfirmed ? parseInt(res.value, 10) : null;
  }

  global.AppDialogs = {
    toast: showToast,
    alert: showAlert,
    confirm: showConfirm,
    promptNumber: showPromptNumber,
    modal: openModal,
    close: closeModal
  };
})(window);
