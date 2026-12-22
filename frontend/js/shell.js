/* AgriGo - Standardized App Shell Mount Controller */
(function () {
  'use strict';

  const NAV_CONFIG = {
    farmer: [
      { key: 'dashboard', label: 'Dashboard', icon: '📊', url: '/farmer/dashboard.html' },
      { key: 'products', label: 'My Products', icon: '🌾', url: '/farmer/products.html' },
      { key: 'add-product', label: 'Add Product', icon: '➕', url: '/farmer/add-product.html' },
      { key: 'orders', label: 'Order Requests', icon: '📦', url: '/farmer/orders.html' },
      { key: 'earnings', label: 'Earnings', icon: '💰', url: '/farmer/earnings.html' },
      { key: 'ratings', label: 'Ratings & Reviews', icon: '⭐', url: '/farmer/ratings.html' },
      { key: 'membership', label: 'AgriGo Membership', icon: '✦', url: '/membership.html' },
      { key: 'profile', label: 'Farm Profile', icon: '👤', url: '/farmer/profile.html' },
    ],
    buyer: [
      { key: 'dashboard', label: 'Dashboard', icon: '📊', url: '/customer/dashboard.html' },
      { key: 'browse', label: 'Browse Products', icon: '🛒', url: '/products.html' },
      { key: 'cart', label: 'My Cart', icon: '🛍️', url: '/customer/cart.html' },
      { key: 'orders', label: 'My Orders', icon: '📦', url: '/customer/orders.html' },
      { key: 'membership', label: 'AgriGo Membership', icon: '✦', url: '/membership.html' },
      { key: 'profile', label: 'My Profile', icon: '👤', url: '/customer/profile.html' },
    ],
    company: [
      { key: 'dashboard', label: 'Dashboard', icon: '📊', url: '/company/dashboard.html' },
      { key: 'post-requirement', label: 'Post Requirement', icon: '⚡', url: '/company/post-requirement.html' },
      { key: 'requirements', label: 'My Requirements', icon: '📋', url: '/company/requirements.html' },
      { key: 'orders', label: 'Bulk Orders', icon: '📦', url: '/company/orders.html' },
      { key: 'browse', label: 'Marketplace', icon: '🌾', url: '/products.html' },
      { key: 'membership', label: 'AgriGo Membership', icon: '✦', url: '/membership.html' },
      { key: 'profile', label: 'Company Profile', icon: '🏢', url: '/company/profile.html' },
    ],
    admin: [
      { key: 'dashboard', label: 'Dashboard', icon: '📊', url: '/admin/dashboard.html' },
      { key: 'finance', label: 'Finance & Ledger', icon: '💳', url: '/admin/finance.html' },
      { key: 'users', label: 'User Directory', icon: '👥', url: '/admin/users.html' },
      { key: 'products', label: 'All Products', icon: '🌾', url: '/admin/products.html' },
      { key: 'requirements', label: 'Requirements', icon: '📋', url: '/admin/requirements.html' },
      { key: 'orders', label: 'All Orders', icon: '📦', url: '/admin/orders.html' },
      { key: 'deliveries', label: 'Deliveries', icon: '🚚', url: '/admin/deliveries.html' },
      { key: 'logistics', label: 'Logistics Partners', icon: '🏢', url: '/admin/logistics.html' },
      { key: 'membership', label: 'Membership Plans', icon: '✦', url: '/membership.html' },
    ],
  };

  function loadPremiumShell() {
    if (document.getElementById('agrigo-role-premium-css')) return;
    const link = document.createElement('link');
    link.id = 'agrigo-role-premium-css';
    link.rel = 'stylesheet';
    link.href = '/css/role-premium.css';
    document.head.appendChild(link);
  }

  function mountRoleValueStrip(role, active) {
    if (active !== 'dashboard') return;
    const content = document.querySelector('.app-content');
    if (!content || document.getElementById('agrigo-role-value-strip')) return;

    const copy = {
      farmer: {
        title: 'Grow your farm business with AgriGo Premium',
        text: 'Get discovered faster by serious buyers and keep every harvest organised.',
        items: [['⚡', 'Priority discovery', 'Your active crops appear earlier in buyer searches.'], ['📈', 'Price intelligence', 'Use demand and rating signals to plan better listings.'], ['✅', 'Verified trust badge', 'Build confidence with a stronger farmer profile.']],
      },
      buyer: {
        title: 'Buy smarter with AgriGo Premium',
        text: 'Save time with nearby produce, harvest alerts and a smoother repeat-order journey.',
        items: [['📍', 'Nearby harvests', 'Find farms using your real GPS location.'], ['🔔', 'Early availability alerts', 'Know when your preferred crops are ready.'], ['🛒', 'Faster repeat checkout', 'Saved delivery details for your next order.']],
      },
      company: {
        title: 'Source at scale with AgriGo Premium',
        text: 'Reduce procurement effort with smarter matching, distance-aware supply and faster response.',
        items: [['⚡', 'Priority requirements', 'Get your bulk requirement in front of matching farms.'], ['📍', 'Distance-aware sourcing', 'Compare supply with real location context.'], ['🤝', 'Procurement support', 'Keep high-value sourcing conversations organised.']],
      },
      admin: {
        title: 'Turn AgriGo into a stronger business',
        text: 'Use role-based plans to create recurring revenue while improving the platform experience.',
        items: [['💳', 'Recurring revenue', 'Membership can add predictable monthly income.'], ['🧭', 'Role entitlements', 'Control benefits for buyers, farmers and companies.'], ['📊', 'Growth visibility', 'Track adoption and value from one operations view.']],
      },
    }[role];
    if (!copy) return;

    const escape = (str) => (window.AgriUI ? window.AgriUI.escapeHtml(str) : String(str || '').replace(/</g, '&lt;'));
    const strip = document.createElement('section');
    strip.id = 'agrigo-role-value-strip';
    strip.className = 'role-value-area';
    strip.innerHTML = `
      <div class="premium-membership-card">
        <div><span class="premium-page-kicker">✦ AGRIGO PREMIUM</span><h3>${escape(copy.title)}</h3><p>${escape(copy.text)}</p></div>
        <a href="/membership.html" class="btn btn-primary btn-sm">View benefits →</a>
      </div>
      <div class="premium-feature-strip">
        ${copy.items.map(([icon, heading, text]) => `<div><b>${icon}</b><span><strong>${escape(heading)}</strong>${escape(text)}</span></div>`).join('')}
      </div>
    `;
    const anchor = content.querySelector('.customer-welcome-panel') || content.querySelector('div[style*="linear-gradient"]') || content.firstElementChild;
    if (anchor) anchor.insertAdjacentElement('afterend', strip);
    else content.prepend(strip);
  }

  function mountAccountDeletionCard(active) {
    if (active !== 'profile') return;
    const content = document.querySelector('.app-content');
    if (!content || document.getElementById('agrigo-account-deletion-card')) return;

    const card = document.createElement('section');
    card.id = 'agrigo-account-deletion-card';
    card.className = 'account-deletion-card';
    card.innerHTML = `
      <div><span class="premium-page-kicker">ACCOUNT CONTROL</span><h3>Delete my AgriGo account</h3><p>This permanently removes your personal profile and GPS details. Financial records may remain anonymised where required for payment reconciliation.</p></div>
      <button type="button" class="btn btn-danger btn-sm" id="btn-delete-agrigo-account">Delete account</button>
    `;
    content.appendChild(card);

    const button = card.querySelector('#btn-delete-agrigo-account');
    if (!button) return;
    button.addEventListener('click', async () => {
      const confirmation = window.prompt('Type DELETE to confirm account deletion:');
      if (confirmation !== 'DELETE') {
        if (window.AgriUI) window.AgriUI.toast('Account deletion was cancelled.', 'info');
        return;
      }
      const password = window.prompt('Enter your current password:');
      if (!password) return;
      button.disabled = true;
      try {
        await AgriGo.api.del('/auth/account', { confirmation, password });
        AgriGo.Auth.clear();
        window.location.href = '/index.html?accountDeleted=1';
      } catch (error) {
        button.disabled = false;
        if (window.AgriUI) window.AgriUI.toast(error.message || 'Account deletion failed.', 'error');
      }
    });
  }

  async function fetchNotificationCount() {
    try {
      if (!AgriGo.Auth.token) return 0;
      const res = await AgriGo.api.get('/notifications');
      return res && res.unread !== undefined ? res.unread : (res && res.notifications ? res.notifications.filter(n => !n.isRead).length : 0);
    } catch (e) {
      return 0;
    }
  }

  function mount({ role, active, title }) {
    loadPremiumShell();
    document.body.dataset.agrigoRole = role;
    // Check authentication and role permission
    const user = AgriGo.Auth.requireRole(role);
    if (!user) return; // will redirect to login
    mountRoleValueStrip(role, active);
    mountAccountDeletionCard(active);

    // Insert Backdrop for mobile drawer
    let backdrop = document.querySelector('.sidebar-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.className = 'sidebar-backdrop';
      document.body.appendChild(backdrop);
    }

    // Mount Sidebar
    const sidebarEl = document.getElementById('app-sidebar');
    if (sidebarEl) {
      const links = NAV_CONFIG[role] || [];
      const userInitials = (user.firstName ? user.firstName[0] : 'U') + (user.lastName ? user.lastName[0] : '');
      const rawFullName = `${user.firstName || ''} ${user.lastName || ''}`.trim() || 'User';
      const escape = (str) => (window.AgriUI ? window.AgriUI.escapeHtml(str) : String(str || '').replace(/</g, '&lt;'));
      const fullName = escape(rawFullName);
      const cleanRole = escape(role);

      sidebarEl.className = 'app-sidebar';
      sidebarEl.innerHTML = `
        <div class="sidebar-header">
          <a href="/index.html" class="sidebar-logo">
            <img class="sidebar-brand-logo" src="/agrigo-logo-light.svg" alt="AgriGo" width="282" height="64">
          </a>
          <span class="sidebar-role-pill">${cleanRole}</span>
        </div>

        <nav class="sidebar-nav">
          <div class="nav-section-title">Navigation</div>
          ${links
            .map(
              (item) => `
            <a href="${item.url}" class="sidebar-link ${item.key === active ? 'active' : ''}">
              <span class="nav-icon">${item.icon}</span>
              <span>${escape(item.label)}</span>
            </a>
          `
            )
            .join('')}
        </nav>

        <div class="sidebar-footer">
          <div class="user-snippet">
            <div class="user-avatar">${escape(userInitials.toUpperCase())}</div>
            <div class="user-info">
              <div class="user-name" title="${fullName}">${fullName}</div>
              <div class="user-role-label">${cleanRole}</div>
            </div>
          </div>
          <button type="button" class="btn-logout" id="sidebar-logout-btn" title="Sign Out">
            ⎋
          </button>
        </div>
      `;

      // Wire logout button
      const logoutBtn = sidebarEl.querySelector('#sidebar-logout-btn');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', () => {
          AgriGo.Auth.logout();
        });
      }
    }

    // Mount Topbar
    const topbarEl = document.getElementById('app-topbar');
    if (topbarEl) {
      const escape = (str) => (window.AgriUI ? window.AgriUI.escapeHtml(str) : String(str || '').replace(/</g, '&lt;'));
      topbarEl.className = 'app-topbar';
      topbarEl.innerHTML = `
        <div class="topbar-left">
          <button type="button" class="btn-mobile-nav" id="btn-toggle-sidebar" aria-label="Toggle navigation drawer">
            ☰
          </button>
          <h1 class="topbar-title">${escape(title || 'Dashboard')}</h1>
        </div>
        <div class="topbar-actions">
          <button type="button" class="role-location-btn" id="btn-shell-location" title="Use your current location">📍 <span id="shell-location-label">Location</span></button>
          <a href="/membership.html" class="role-membership-pill">✦ Premium benefits</a>
          <a href="/products.html" class="btn btn-outline btn-sm" style="font-size:0.82rem; padding:5px 12px;">
            🌾 Marketplace
          </a>
          <button type="button" class="btn-icon" id="btn-notifications" title="Notifications">
            🔔
            <span class="notification-badge" id="notif-badge" style="display:none;">0</span>
          </button>
          <button type="button" class="btn btn-secondary btn-sm" id="topbar-logout-btn">
            Logout
          </button>
        </div>
      `;

      // Topbar logout
      const topbarLogout = topbarEl.querySelector('#topbar-logout-btn');
      if (topbarLogout) {
        topbarLogout.addEventListener('click', () => AgriGo.Auth.logout());
      }

      // Toggle drawer event
      const toggleBtn = topbarEl.querySelector('#btn-toggle-sidebar');
      if (toggleBtn && sidebarEl && backdrop) {
        const toggleDrawer = () => {
          sidebarEl.classList.toggle('open');
          backdrop.classList.toggle('active');
        };
        toggleBtn.addEventListener('click', toggleDrawer);
        backdrop.addEventListener('click', toggleDrawer);
      }

      const updateBadge = (count) => {
        const badge = document.getElementById('notif-badge');
        if (badge) {
          if (count > 0) {
            badge.textContent = count > 99 ? '99+' : count;
            badge.style.display = 'flex';
          } else {
            badge.textContent = '0';
            badge.style.display = 'none';
          }
        }
      };

      const locationBtn = topbarEl.querySelector('#btn-shell-location');
      const locationLabel = topbarEl.querySelector('#shell-location-label');
      try {
        const savedLocation = window.AgriUI && window.AgriUI.getSavedLocation ? window.AgriUI.getSavedLocation() : null;
        if (savedLocation && locationLabel) locationLabel.textContent = `${Number(savedLocation.lat).toFixed(2)}, ${Number(savedLocation.lng).toFixed(2)}`;
      } catch (e) { /* optional location enhancement */ }
      if (locationBtn) {
        locationBtn.addEventListener('click', () => {
          if (!window.AgriUI || !window.AgriUI.requestCurrentLocation) {
            if (window.AgriUI) window.AgriUI.toast('Location service is not available on this device.', 'warning');
            return;
          }
          locationBtn.disabled = true;
          window.AgriUI.requestCurrentLocation({
            onSuccess: (location) => {
              locationBtn.disabled = false;
              if (locationLabel) locationLabel.textContent = `${Number(location.lat).toFixed(2)}, ${Number(location.lng).toFixed(2)}`;
              if (window.AgriUI) window.AgriUI.toast('Current location saved for nearby produce and delivery.', 'success');
            },
            onError: (message) => {
              locationBtn.disabled = false;
              if (window.AgriUI) window.AgriUI.toast(message, 'warning');
            },
          });
        });
      }

      // Notifications badge load
      fetchNotificationCount().then(updateBadge);

      // Notification click handler
      const notifBtn = topbarEl.querySelector('#btn-notifications');
      if (notifBtn) {
        notifBtn.addEventListener('click', async () => {
          try {
            const res = await AgriGo.api.get('/notifications');
            const notifs = (res && res.notifications) || [];
            const escape = (str) => (window.AgriUI ? window.AgriUI.escapeHtml(str) : String(str || '').replace(/</g, '&lt;'));

            let contentHtml = '';
            if (!notifs.length) {
              contentHtml = '<p style="text-align:center; color:var(--text-muted); padding:20px;">No notifications yet.</p>';
            } else {
              contentHtml = `
                <div style="display:flex; flex-direction:column; gap:12px; max-height:400px; overflow-y:auto;">
                  ${notifs.map((n) => `
                    <div style="padding:12px; border-radius:var(--radius-sm); border:1px solid var(--border); background:${n.isRead ? 'var(--bg-surface)' : 'var(--cream)'};">
                      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
                        <strong style="font-size:0.92rem; color:var(--dark-green);">${escape(n.title)}</strong>
                        <span style="font-size:0.75rem; color:var(--text-muted);">${n.createdAt ? new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</span>
                      </div>
                      <div style="font-size:0.85rem; color:var(--text-secondary);">${escape(n.message)}</div>
                    </div>
                  `).join('')}
                </div>
              `;
            }

            if (window.AgriUI) {
              window.AgriUI.openModal({
                title: 'Notifications',
                contentHtml,
                buttons: [
                  {
                    label: 'Mark all as read',
                    className: 'btn-primary btn-sm',
                    onClick: async (close) => {
                      try {
                        await AgriGo.api.post('/notifications/read-all', {});
                        updateBadge(0);
                        if (window.AgriUI) window.AgriUI.toast('All notifications marked as read', 'success');
                      } catch (e) {
                        console.error(e);
                      }
                      close();
                    },
                  },
                  {
                    label: 'Close',
                    className: 'btn-secondary btn-sm',
                    onClick: (close) => close(),
                  },
                ],
              });
            }
          } catch (e) {
            if (window.AgriUI) window.AgriUI.toast('Failed to load notifications: ' + e.message, 'error');
          }
        });
      }
    }
  }

  window.AgriShell = { mount };
})();
