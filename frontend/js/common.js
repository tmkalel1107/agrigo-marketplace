/* AgriGo - Shared UI Utilities and Helper Methods */
(function () {
  'use strict';

  /** HTML escape helper to prevent XSS */
  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /** Format number as INR currency (₹12,450.00) */
  function formatINR(n) {
    const num = Number(n) || 0;
    return '₹' + num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /** Format quantity: tonnes if >= 1000 kg, else kg */
  function formatQty(kg) {
    const val = Number(kg) || 0;
    if (val >= 1000) {
      const tonnes = val / 1000;
      return `${tonnes % 1 === 0 ? tonnes : tonnes.toFixed(2)} t (${val.toLocaleString('en-IN')} kg)`;
    }
    return `${val.toLocaleString('en-IN')} kg`;
  }

  /** Format ISO date into readable string: "15 Oct 2026" */
  function formatDate(d) {
    if (!d) return '—';
    try {
      const date = new Date(d);
      if (isNaN(date.getTime())) return d;
      return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    } catch (e) {
      return d;
    }
  }

  /** Toast notification container & system */
  function toast(message, type = 'info') {
    let container = document.getElementById('toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'toast-container';
      container.setAttribute('aria-live', 'polite');
      document.body.appendChild(container);
    }

    const toastEl = document.createElement('div');
    toastEl.className = `toast toast-${type}`;

    const icons = {
      success: '✓',
      error: '✕',
      info: 'ℹ',
      warning: '⚠',
    };

    toastEl.innerHTML = `
      <span style="font-weight:bold; font-size:1.1rem;">${icons[type] || 'ℹ'}</span>
      <div style="flex:1;">${escapeHtml(message)}</div>
    `;

    container.appendChild(toastEl);

    setTimeout(() => {
      toastEl.style.opacity = '0';
      toastEl.style.transform = 'translateY(10px)';
      setTimeout(() => toastEl.remove(), 300);
    }, 4000);
  }

  /** Display an inline error box inside a container element */
  function showError(containerEl, message) {
    if (!containerEl) return;
    if (!message) {
      containerEl.innerHTML = '';
      containerEl.style.display = 'none';
      return;
    }
    containerEl.style.display = 'block';
    containerEl.innerHTML = `
      <div class="alert alert-danger" role="alert">
        <span>⚠</span>
        <span>${escapeHtml(message)}</span>
      </div>
    `;
  }

  /** Render an error state with optional retry button */
  function renderError(containerEl, message = 'Failed to load data from server.', onRetryFn = null) {
    if (!containerEl) return;
    containerEl.innerHTML = `
      <div class="card" style="text-align:center; padding:40px 20px; border:1px solid #ffcdd2; background:#ffebee;">
        <div style="font-size:2.2rem; margin-bottom:12px;">⚠️</div>
        <h3 style="color:#c62828; margin-bottom:8px; font-size:1.15rem;">Unable to Load Data</h3>
        <p style="color:#555; max-width:480px; margin:0 auto 16px auto; font-size:0.92rem;">${escapeHtml(message)}</p>
        ${
          onRetryFn
            ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-retry-action" style="background:#fff;">↻ Retry</button>`
            : ''
        }
      </div>
    `;
    if (onRetryFn) {
      const btn = containerEl.querySelector('#btn-retry-action');
      if (btn) btn.addEventListener('click', onRetryFn);
    }
  }

  /** Render loading skeleton/spinner */
  function renderLoading(containerEl, message = 'Loading data...') {
    if (!containerEl) return;
    containerEl.innerHTML = `
      <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; padding:60px 20px; gap:14px;">
        <div class="spinner" style="width:36px; height:36px; border-width:3px; border-color:var(--primary) transparent var(--primary) transparent;"></div>
        <span style="color:var(--muted); font-size:0.92rem; font-weight:500;">${escapeHtml(message)}</span>
      </div>
    `;
  }

  /** Toggle button loading state */
  function setLoading(button, isLoading, text = 'Please wait...') {
    if (!button) return;
    if (isLoading) {
      button.dataset.originalText = button.innerHTML;
      button.disabled = true;
      button.classList.add('loading');
      button.innerHTML = `<span class="spinner"></span> <span>${escapeHtml(text)}</span>`;
    } else {
      button.disabled = false;
      button.classList.remove('loading');
      if (button.dataset.originalText) {
        button.innerHTML = button.dataset.originalText;
      }
    }
  }

  /** Render empty state inside an element */
  function renderEmpty(containerEl, title = 'No records found', hint = 'There are no items to display right now.', actionBtnHtml = '') {
    if (!containerEl) return;
    containerEl.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🌾</div>
        <h3 class="empty-title">${escapeHtml(title)}</h3>
        <p class="empty-hint">${escapeHtml(hint)}</p>
        ${actionBtnHtml}
      </div>
    `;
  }

  /** Generate a standardized status badge HTML string */
  function statusBadge(status) {
    if (!status) return '—';
    const clean = String(status).toLowerCase().trim();
    const labels = {
      awaiting_payment: 'Awaiting Payment',
      pending: 'Pending',
      confirmed: 'Confirmed',
      in_progress: 'In Progress',
      delivered: 'Delivered',
      cancelled: 'Cancelled',
      accepted: 'Accepted',
      rejected: 'Rejected',
      ready: 'Ready for Pickup',
      assigned: 'Driver Assigned',
      pickup_scheduled: 'Pickup Scheduled',
      picked_up: 'Picked Up',
      in_transit: 'In Transit',
      open: 'Open',
      fulfilled: 'Fulfilled',
      active: 'Active',
      sold_out: 'Sold Out',
      paid: 'Paid',
      refund_pending: 'Refund Pending',
      partially_refunded: 'Partially Refunded',
      refunded: 'Refunded',
    };
    const label = labels[clean] || clean.replace(/_/g, ' ');
    return `<span class="badge badge-${clean}">${escapeHtml(label)}</span>`;
  }

  /** Render star rating badge with review count */
  function starRating(avg, count) {
    const rating = Number(avg) || 0;
    const countVal = count !== undefined ? Number(count) : null;
    const stars = '★'.repeat(Math.round(rating)) + '☆'.repeat(5 - Math.round(rating));
    return `
      <span class="star-rating" title="${rating.toFixed(1)} out of 5 stars">
        <span>${stars}</span>
        <strong style="color:var(--dark-green); margin-left:4px;">${rating ? rating.toFixed(1) : 'New'}</strong>
        ${countVal !== null ? `<span class="star-count">(${countVal})</span>` : ''}
      </span>
    `;
  }

  /** Modal Dialog System - supports both DOM Elements and {title, contentHtml, buttons} objects */
  function openModal(target) {
    if (!target) return null;

    // 1. Check if target is a DOM element or selector string for an existing modal element
    let el = null;
    if (typeof target === 'string') {
      el = document.querySelector(target);
    } else if (target instanceof HTMLElement || (target && target.nodeType === 1)) {
      el = target;
    }

    if (el) {
      el.classList.add('open');
      el.classList.add('active');
      el.setAttribute('aria-hidden', 'false');
      // Backdrop click dismiss for element modals
      if (!el._backdropDismissAttached) {
        el.addEventListener('click', (e) => {
          if (e.target === el) closeModal(el);
        });
        el._backdropDismissAttached = true;
      }
      return el;
    }

    // 2. Object-style modal: { title, contentHtml, buttons }
    closeModal();
    const { title, contentHtml, buttons = [] } = target;
    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop active open';
    overlay.id = 'global-modal';

    const modalBox = document.createElement('div');
    modalBox.className = 'modal-card';
    modalBox.innerHTML = `
      <div class="modal-header">
        <h3 style="margin:0; font-size:1.2rem;">${escapeHtml(title || 'Dialog')}</h3>
        <button type="button" class="modal-close" id="modal-close-btn">&times;</button>
      </div>
      <div class="modal-body" style="padding:20px; max-height:75vh; overflow-y:auto;">
        ${contentHtml || ''}
      </div>
      ${
        buttons.length
          ? `
        <div class="modal-footer" style="padding:14px 20px; border-top:1px solid var(--border); display:flex; justify-content:flex-end; gap:10px;">
          ${buttons
            .map(
              (b, idx) => `
            <button type="button" class="btn ${b.className || 'btn-secondary'}" data-btn-idx="${idx}">${escapeHtml(b.label)}</button>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }
    `;

    overlay.appendChild(modalBox);
    document.body.appendChild(overlay);

    const closeBtn = modalBox.querySelector('#modal-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', () => closeModal());
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });

    buttons.forEach((b, idx) => {
      const btnEl = modalBox.querySelector(`button[data-btn-idx="${idx}"]`);
      if (btnEl && b.onClick) {
        btnEl.addEventListener('click', () => b.onClick(() => closeModal()));
      }
    });

    return overlay;
  }

  function closeModal(target) {
    if (target) {
      let el = null;
      if (typeof target === 'string') el = document.querySelector(target);
      else if (target instanceof HTMLElement || (target && target.nodeType === 1)) el = target;
      if (el) {
        el.classList.remove('open');
        el.classList.remove('active');
        el.setAttribute('aria-hidden', 'true');
        return;
      }
    }

    // Close dynamic global modal
    const existing = document.getElementById('global-modal');
    if (existing) existing.remove();

    // If closeModal() called without arguments, also close any open element modals
    if (!target) {
      document.querySelectorAll('.modal.open, .modal.active, .modal-backdrop.active').forEach((m) => {
        m.classList.remove('open');
        m.classList.remove('active');
        m.setAttribute('aria-hidden', 'true');
      });
    }
  }

  /** Debounce wrapper for search inputs */
  function debounce(fn, delay = 300) {
    let timeout;
    return function (...args) {
      clearTimeout(timeout);
      timeout = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  /** Read URL query parameter */
  function qs(name) {
    const params = new URLSearchParams(window.location.search);
    return params.get(name);
  }

  /** Read the last real GPS location captured on this device/browser. */
  function getSavedLocation() {
    try {
      const value = JSON.parse(localStorage.getItem('agrigo_location') || 'null');
      if (value && Number.isFinite(Number(value.lat)) && Number.isFinite(Number(value.lng))) return value;
    } catch (e) { /* ignore malformed local storage */ }
    return null;
  }

  /** Ask for device GPS permission and persist coordinates for nearby search/checkout. */
  function requestCurrentLocation({ onSuccess, onError } = {}) {
    if (!navigator.geolocation) {
      const message = 'This device/browser does not support location services.';
      if (onError) onError(message);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const location = {
          lat: Number(position.coords.latitude),
          lng: Number(position.coords.longitude),
          accuracy: Number(position.coords.accuracy || 0),
          capturedAt: new Date().toISOString(),
        };
        try { localStorage.setItem('agrigo_location', JSON.stringify(location)); } catch (e) { /* best effort */ }
        if (onSuccess) onSuccess(location);
      },
      (error) => {
        const message = error && error.code === 1
          ? 'Location permission was denied. Enable it in phone/browser settings.'
          : `Could not detect your location${error && error.message ? `: ${error.message}` : '.'}`;
        if (onError) onError(message);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  }

  // Export to global window
  window.AgriUI = {
    escapeHtml,
    formatINR,
    formatQty,
    formatDate,
    toast,
    showError,
    renderError,
    renderLoading,
    setLoading,
    renderEmpty,
    statusBadge,
    starRating,
    openModal,
    closeModal,
    debounce,
    qs,
    getSavedLocation,
    requestCurrentLocation,
  };
})();
