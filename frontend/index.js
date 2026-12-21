document.addEventListener('DOMContentLoaded', () => {
  // Check user authentication state and update navbar
  if (window.AgriGo && AgriGo.Auth) {
    const user = AgriGo.Auth.user;
    const token = AgriGo.Auth.token;
    const navActions = document.getElementById('nav-actions');

    if (token && user && navActions) {
      const homeUrl = AgriGo.Auth.homeFor(user.role);
      const safeName = window.AgriUI && AgriUI.escapeHtml
        ? AgriUI.escapeHtml(user.firstName || 'My')
        : String(user.firstName || 'My').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      
      const currentLangLabel = (window.AgriI18n && window.AgriI18n.current === 'mr') ? 'English' : 'मराठी';

      navActions.innerHTML = `
        <button type="button" id="lang-toggle-btn" class="lang-toggle-btn" title="भाषा बदला / Change Language">
          <span class="lang-icon">🌐</span> <span id="current-lang-label">${currentLangLabel}</span>
        </button>
        <a href="${homeUrl}" class="btn btn-secondary" style="font-size:0.88rem; padding:8px 16px;">
          📊 ${safeName} Dashboard
        </a>
        <button type="button" id="landing-logout-btn" class="btn btn-outline" style="font-size:0.88rem; padding:8px 16px; border-color:var(--border);">
          Logout
        </button>
      `;

      const toggleBtn = document.getElementById('lang-toggle-btn');
      if (toggleBtn && window.AgriI18n) {
        toggleBtn.addEventListener('click', window.AgriI18n.toggle);
      }

      const logoutBtn = document.getElementById('landing-logout-btn');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', () => {
          AgriGo.Auth.logout();
        });
      }
    }
  }

  // Mobile menu toggle logic
  const mobileBtn = document.getElementById('mobile-menu-btn');
  const navLinks = document.querySelector('.nav-links');

  if (mobileBtn) {
    mobileBtn.addEventListener('click', () => {
      const isExpanded = navLinks.style.display === 'flex';
      navLinks.style.display = isExpanded ? 'none' : 'flex';
      if (!isExpanded) {
        navLinks.style.flexDirection = 'column';
        navLinks.style.position = 'absolute';
        navLinks.style.top = '100%';
        navLinks.style.left = '0';
        navLinks.style.width = '100%';
        navLinks.style.background = '#FFFFFF';
        navLinks.style.padding = '20px';
        navLinks.style.boxShadow = '0 8px 16px rgba(0,0,0,0.1)';
      }
    });
  }

  // Smooth scroll offset for sticky navbar
  document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function (e) {
      const targetId = this.getAttribute('href');
      if (targetId === '#') return;
      const target = document.querySelector(targetId);
      if (target) {
        e.preventDefault();
        const headerOffset = 80;
        const elementPosition = target.getBoundingClientRect().top;
        const offsetPosition = elementPosition + window.pageYOffset - headerOffset;

        window.scrollTo({
          top: offsetPosition,
          behavior: 'smooth'
        });
      }
    });
  });

  // Role Selection Logic
  const roleCards = document.querySelectorAll('.role-card');
  roleCards.forEach(card => {
    card.addEventListener('click', (e) => {
      // If the user clicked the button or a link inside, let it navigate normally but show state
      if (e.target.closest('a')) {
        roleCards.forEach(c => c.classList.remove('selected'));
        card.classList.add('selected');
        return;
      }
      
      roleCards.forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      
      const url = card.getAttribute('data-url');
      if (url) {
        setTimeout(() => {
          window.location.href = url;
        }, 300);
      }
    });
  });
});
