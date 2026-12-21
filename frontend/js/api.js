/* AgriGo - shared API helper used by every page.
   Loaded with:  <script src="/js/api.js"></script>  (or ../js/api.js from a sub-folder)
   The backend serves this frontend, so API calls use relative URLs like /api/products. */
(function () {
  // The bundled Capacitor app cannot reach the Mac's localhost from a phone.
  // Set AGRIGO_API_BASE to the permanent HTTPS deployment URL before creating
  // the production APK. The current ngrok value remains only as a local-demo
  // fallback until the permanent Render URL is known.
  const NATIVE_API_BASE = window.AGRIGO_API_BASE || 'https://wildcat-debating-chance.ngrok-free.dev/api';
  const isNativeApp = Boolean(
    window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()
  ) || window.location.protocol === 'capacitor:';
  const API_BASE = window.AGRIGO_API_BASE || (isNativeApp ? NATIVE_API_BASE : '/api');

  const Auth = {
    get token() { try { return localStorage.getItem('agrigo_token'); } catch (e) { return null; } },
    get user() { try { return JSON.parse(localStorage.getItem('agrigo_user') || 'null'); } catch (e) { return null; } },
    save(token, user) { localStorage.setItem('agrigo_token', token); localStorage.setItem('agrigo_user', JSON.stringify(user)); },
    clear() {
      localStorage.removeItem('agrigo_token');
      localStorage.removeItem('agrigo_user');
      localStorage.removeItem('agrigo_cart');
    },
    /** Where each role lands after login */
    homeFor(role) {
      return { farmer: '/farmer/dashboard.html', buyer: '/customer/dashboard.html', company: '/company/dashboard.html', admin: '/admin/dashboard.html' }[role] || '/index.html';
    },
    /** Call at the top of a protected page. Sends the visitor to login if the role does not match. */
    requireRole(...roles) {
      const u = this.user;
      if (!this.token || !u || (roles.length && !roles.includes(u.role))) { window.location.href = '/login.html'; return null; }
      return u;
    },
    logout() { this.clear(); window.location.href = '/index.html'; },
  };

  async function request(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (Auth.token) headers.Authorization = 'Bearer ' + Auth.token;
    let res;
    try {
      res = await fetch(API_BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    } catch (e) {
      throw new Error('Cannot reach the AgriGo server. Is the backend running?');
    }
    let data = {};
    try { data = await res.json(); } catch (e) { /* non-JSON response */ }
    if (res.status === 401 && Auth.token) { Auth.clear(); window.location.href = '/login.html'; }
    if (!res.ok || data.success === false) {
      const err = new Error(data.message || 'Request failed (' + res.status + ')');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  const qs = (params) => {
    const p = new URLSearchParams();
    Object.entries(params || {}).forEach(([k, v]) => { if (v !== '' && v !== null && v !== undefined) p.append(k, v); });
    const s = p.toString();
    return s ? '?' + s : '';
  };

  const api = {
    get: (path, params) => request('GET', path + qs(params)),
    post: (path, body) => request('POST', path, body || {}),
    put: (path, body) => request('PUT', path, body),
    patch: (path, body) => request('PATCH', path, body || {}),
    del: (path) => request('DELETE', path),
  };

  window.AgriGo = { api, Auth };
})();
