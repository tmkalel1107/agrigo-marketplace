/* AgriGo - Public Marketplace Catalog Controller */
const PRODUCT_IMAGE_MAP = {
  wheat: 'https://images.unsplash.com/photo-1574323347407-f5e1ad6d020b?auto=format&fit=crop&w=1200&q=80',
  rice: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?auto=format&fit=crop&w=1200&q=80',
  tomato: 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?auto=format&fit=crop&w=1200&q=80',
  potato: 'https://images.unsplash.com/photo-1518977676601-b53f82aba655?auto=format&fit=crop&w=1200&q=80',
  onion: 'https://images.unsplash.com/photo-1603112579618-3df49a09f9b8f?auto=format&fit=crop&w=1200&q=80',
  'red onion': 'https://images.unsplash.com/photo-1603112579618-3df49a09f9b8f?auto=format&fit=crop&w=1200&q=80',
  broccoli: 'https://images.unsplash.com/photo-1615485290382-441e4d049cb5?auto=format&fit=crop&w=1200&q=80',
  soybean: '/yellow_soybean.png',
  'yellow soybean': '/yellow_soybean.png',
  'sunflower': 'https://images.unsplash.com/photo-1471193945509-9ad0617afabf?auto=format&fit=crop&w=1200&q=80',
  'sunflower seed': 'https://images.unsplash.com/photo-1471193945509-9ad0617afabf?auto=format&fit=crop&w=1200&q=80',
  'sunflower seeds': 'https://images.unsplash.com/photo-1471193945509-9ad0617afabf?auto=format&fit=crop&w=1200&q=80',
  'tur dal': 'https://images.unsplash.com/photo-1604908554101-10c2371d8208?auto=format&fit=crop&w=1200&q=80',
  'pigeon pea': 'https://images.unsplash.com/photo-1604908554101-10c2371d8208?auto=format&fit=crop&w=1200&q=80',
  dal: 'https://images.unsplash.com/photo-1604908554101-10c2371d8208?auto=format&fit=crop&w=1200&q=80',
  maize: 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?auto=format&fit=crop&w=1200&q=80',
  corn: 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?auto=format&fit=crop&w=1200&q=80',
  cotton: 'https://images.unsplash.com/photo-1591701698697-df90d140d8d5?auto=format&fit=crop&w=1200&q=80',
  groundnut: 'https://images.unsplash.com/photo-1603048588665-791ca8aea617?auto=format&fit=crop&w=1200&q=80',
  peanut: 'https://images.unsplash.com/photo-1603048588665-791ca8aea617?auto=format&fit=crop&w=1200&q=80',
  turmeric: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?auto=format&fit=crop&w=1200&q=80',
  pomegranate: 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1200&q=80',
  grape: 'https://images.unsplash.com/photo-1615485290382-441e4d049cb5?auto=format&fit=crop&w=1200&q=80',
  grapes: 'https://images.unsplash.com/photo-1615485290382-441e4d049cb5?auto=format&fit=crop&w=1200&q=80',
  'green chilli': 'https://images.unsplash.com/photo-1584515933487-779824d29309?auto=format&fit=crop&w=1200&q=80',
  chilli: 'https://images.unsplash.com/photo-1584515933487-779824d29309?auto=format&fit=crop&w=1200&q=80',
  chili: 'https://images.unsplash.com/photo-1584515933487-779824d29309?auto=format&fit=crop&w=1200&q=80',
};
const GENERIC_FARM_IMAGE = 'https://images.unsplash.com/photo-1501004318641-b39e6451bec6?auto=format&fit=crop&w=1200&q=80';

function normalizeProductName(name = '') {
  return String(name)
    .toLowerCase()
    .replace(/[_/\\]+/g, ' ')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeLegacyCropAsset(url = '') {
  const cleaned = String(url).toLowerCase();
  return cleaned.includes('yellow_soybean') ||
    cleaned.includes('red_onion') ||
    cleaned.includes('sunflower_seeds') ||
    cleaned.includes('tur_dal') ||
    cleaned.includes('/wheat') ||
    cleaned.includes('wheat.png') ||
    cleaned.includes('generic') ||
    (cleaned.endsWith('.png') && (cleaned.includes('soybean') || cleaned.includes('onion') || cleaned.includes('wheat') || cleaned.includes('tur') || cleaned.includes('sunflower')));
}

function resolveProductImage(product, fallbackImage = GENERIC_FARM_IMAGE) {
  const explicitUrl = product && (product.imageUrl || product.imgUrl || product.image || product.productImageUrl);
  const productName = typeof product === 'string' ? product : (product && product.name ? product.name : '');
  const normalizedName = normalizeProductName(productName);

  if (explicitUrl && !looksLikeLegacyCropAsset(explicitUrl)) {
    return explicitUrl;
  }

  if (!normalizedName) return fallbackImage;

  for (const [key, imageUrl] of Object.entries(PRODUCT_IMAGE_MAP)) {
    const normalizedKey = normalizeProductName(key);
    if (
      normalizedName === normalizedKey ||
      normalizedName.includes(normalizedKey) ||
      normalizedKey.includes(normalizedName)
    ) {
      return imageUrl;
    }
  }

  return fallbackImage;
}

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('search-input');
  const gradeSelect = document.getElementById('grade-select');
  const locationInput = document.getElementById('location-input');
  const sortSelect = document.getElementById('sort-select');
  const categoryChips = document.getElementById('category-chips');
  const productGrid = document.getElementById('product-grid');
  const errorBox = document.getElementById('marketplace-error-container');
  const countHeading = document.getElementById('results-count-heading');
  const filterSummary = document.getElementById('active-filter-summary');
  const cartCountBadge = document.getElementById('cart-count-badge');
  const floatingCartCount = document.getElementById('floating-cart-count');
  const authNavBtn = document.getElementById('auth-nav-btn');
  const detectLocationBtn = document.getElementById('detect-location-btn');
  const marketLocationLabel = document.querySelector('.market-location');
  const freshPlusMode = document.getElementById('fresh-plus-mode');

  let activeCategory = AgriUI.qs('category') || '';
  let activeSearch = AgriUI.qs('q') || '';
  let activeGrade = AgriUI.qs('grade') || '';
  let activeSort = AgriUI.qs('sort') || '';

  // Initialize form controls from URL
  if (activeCategory) {
    document.querySelectorAll('.chip-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.category === activeCategory);
    });
  }
  if (activeSearch) searchInput.value = activeSearch;
  if (activeGrade) gradeSelect.value = activeGrade;
  if (['newest', 'price', 'rating', 'quantity', 'distance'].includes(activeSort)) sortSelect.value = activeSort;

  // Setup Auth Navbar State
  function updateNavAuth() {
    const user = AgriGo.Auth.user;
    if (AgriGo.Auth.token && user) {
      authNavBtn.textContent = `📊 ${user.firstName || 'My'} Dashboard`;
      authNavBtn.href = AgriGo.Auth.homeFor(user.role);
    }
  }
  updateNavAuth();

  // Cart Storage Management
  function getCart() {
    try {
      return JSON.parse(localStorage.getItem('agrigo_cart') || '[]');
    } catch (e) {
      return [];
    }
  }

  function saveCart(cart) {
    localStorage.setItem('agrigo_cart', JSON.stringify(cart));
    updateCartBadges();
  }

  function updateCartBadges() {
    const cart = getCart();
    const totalItems = cart.reduce((sum, item) => sum + (Number(item.quantityKg) || 0), 0);
    const lineCount = cart.length;
    if (cartCountBadge) cartCountBadge.textContent = lineCount;
    if (floatingCartCount) floatingCartCount.textContent = `${lineCount} item${lineCount === 1 ? '' : 's'} (${totalItems} kg)`;
  }
  updateCartBadges();

  function refreshLocationLabel() {
    if (!marketLocationLabel) return;
    const saved = AgriUI.getSavedLocation ? AgriUI.getSavedLocation() : null;
    marketLocationLabel.textContent = saved ? '📍 Nearby farms' : '📍 Select your location';
  }
  refreshLocationLabel();

  async function enableFreshPlusMode() {
    const user = AgriGo.Auth.user;
    if (!AgriGo.Auth.token || !user || user.role !== 'buyer') return;
    try {
      const [membershipRes, profileRes] = await Promise.all([
        AgriGo.api.get('/membership/me'),
        AgriGo.api.get('/auth/me'),
      ]);
      if (!membershipRes.membership?.isPremium) return;
      if (freshPlusMode) freshPlusMode.style.display = 'inline';

      const profile = profileRes.profile || {};
      if (!AgriUI.getSavedLocation || !AgriUI.getSavedLocation()) {
        const lat = Number(profile.latitude);
        const lng = Number(profile.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          localStorage.setItem('agrigo_location', JSON.stringify({ lat, lng, capturedAt: new Date().toISOString(), source: 'profile' }));
        }
      }
      if (sortSelect.value === 'newest' && AgriUI.getSavedLocation && AgriUI.getSavedLocation()) {
        sortSelect.value = 'distance';
      }
      refreshLocationLabel();
    } catch (error) {
      // Marketplace remains usable if the optional premium context request fails.
      console.warn('Could not enable Fresh+ marketplace mode', error);
    }
  }

  function addToCart(product, quantityKg) {
    const qty = Number(quantityKg) || 1;
    if (qty <= 0) {
      AgriUI.toast('Quantity must be greater than 0', 'warning');
      return;
    }
    if (qty > product.quantityKg) {
      AgriUI.toast(`Only ${product.quantityKg} kg available`, 'error');
      return;
    }

    const cart = getCart();
    const existingIndex = cart.findIndex((it) => it.productId === product.id);

    if (existingIndex >= 0) {
      const newQty = cart[existingIndex].quantityKg + qty;
      if (newQty > product.quantityKg) {
        AgriUI.toast(`Cannot add more than available ${product.quantityKg} kg`, 'warning');
        return;
      }
      cart[existingIndex].quantityKg = newQty;
    } else {
      cart.push({
        productId: product.id,
        name: product.name,
        pricePerKg: product.pricePerKg,
        grade: product.grade,
        imageUrl: product.imageUrl,
        farmerName: product.farmerName,
        farmerId: product.farmerId,
        availableKg: product.quantityKg,
        quantityKg: qty,
      });
    }

    saveCart(cart);
    AgriUI.toast(`Added ${qty} kg ${product.name} to cart!`, 'success');
  }

  // Fetch & Render Products
  async function loadProducts() {
    AgriUI.renderLoading(productGrid, 'Searching agricultural listings...');
    errorBox.style.display = 'none';

    const savedLocation = AgriUI.getSavedLocation ? AgriUI.getSavedLocation() : null;
    const params = {
      q: searchInput.value.trim(),
      category: activeCategory,
      grade: gradeSelect.value,
      location: locationInput.value.trim(),
      sort: sortSelect.value,
      lat: savedLocation ? savedLocation.lat : '',
      lng: savedLocation ? savedLocation.lng : '',
    };

    try {
      const res = await AgriGo.api.get('/products', params);
      const products = res.products || [];

      countHeading.textContent = `${products.length} Crop${products.length === 1 ? '' : 's'} Available`;
      filterSummary.textContent = activeCategory ? `Category: ${activeCategory.toUpperCase()}` : 'All Produce';

      if (!products.length) {
        AgriUI.renderEmpty(
          productGrid,
          'No matching produce found',
          'Try clearing your search terms or adjusting the category filters.',
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-reset-filters" style="margin-top:10px;">Reset All Filters</button>'
        );
        const resetBtn = document.getElementById('btn-reset-filters');
        if (resetBtn) {
          resetBtn.addEventListener('click', () => {
            searchInput.value = '';
            gradeSelect.value = '';
            locationInput.value = '';
            activeCategory = '';
            document.querySelectorAll('.chip-btn').forEach((b) => b.classList.toggle('active', b.dataset.category === ''));
            loadProducts();
          });
        }
        return;
      }

      productGrid.innerHTML = products
        .map((p) => {
          const imgSrc = resolveProductImage(p);

          return `
          <article class="product-card" data-product-id="${p.id}">
            <div class="product-thumb">
              <img src="${AgriUI.escapeHtml(imgSrc)}" alt="${AgriUI.escapeHtml(p.name)}" onerror="this.onerror=null;this.src='${GENERIC_FARM_IMAGE}';">
              <div class="product-badges">
                <span class="badge badge-grade-${(p.grade || 'B').toLowerCase()}">Grade ${p.grade}</span>
                <span class="badge badge-active">${AgriUI.escapeHtml(p.category)}</span>
              </div>
              <span class="product-fresh-tag">Fresh harvest</span>
            </div>

            <div class="product-content">
              <div class="product-title-row">
                <div>
                  <h3>${AgriUI.escapeHtml(p.name)}</h3>
                  <span class="product-unit">Available in bulk · per kg</span>
                </div>
              </div>

              <div class="product-farmer-row">
                <span class="farmer-avatar">${(p.farmerName || 'F').slice(0, 1).toUpperCase()}</span>
                <div>
                  <strong>${AgriUI.escapeHtml(p.farmerName || 'Farmer')}</strong>
                  <span>${p.farmerVerified ? '✓ Verified farm' : 'Local producer'}</span>
                </div>
                <span class="product-rating">${p.farmerRating ? `★ ${Number(p.farmerRating).toFixed(1)}` : 'New'}</span>
              </div>

              <div style="margin-top:auto;">
                <div class="product-price-row">
                  <div>
                    <span class="product-price-label">Price per kg</span>
                    <strong class="product-price">${AgriUI.formatINR(p.pricePerKg)}</strong>
                  </div>
                  <div style="text-align:right;">
                    <span class="product-price-label">In stock</span>
                    <strong class="product-stock">${AgriUI.formatQty(p.quantityKg)} kg</strong>
                  </div>
                </div>

                <div class="product-actions">
                  <button type="button" class="btn btn-outline btn-sm btn-view-details" data-id="${p.id}">
                    View details
                  </button>
                  <button type="button" class="btn btn-primary btn-sm btn-quick-cart" data-id="${p.id}">
                    + Add 50 kg
                  </button>
                </div>
              </div>
            </div>
          </article>
        `;
        })
        .join('');

      // Wire card action buttons
      productGrid.querySelectorAll('.btn-view-details').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = products.find((x) => x.id === btn.dataset.id);
          if (p) openProductModal(p);
        });
      });

      productGrid.querySelectorAll('.btn-quick-cart').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = products.find((x) => x.id === btn.dataset.id);
          if (p) addToCart(p, 50); // default 50kg quick add
        });
      });
    } catch (err) {
      errorBox.style.display = 'block';
      AgriUI.renderError(errorBox, err.message || 'Failed to load produce catalog from server.', loadProducts);
      productGrid.innerHTML = '';
    }
  }

  // Product Details Modal
  function openProductModal(p) {
    const modalImg = resolveProductImage(p);

    const modalHtml = `
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:20px; align-items:start;">
        <div style="border-radius:var(--radius-md); overflow:hidden; border:1px solid var(--border); background:#f9fbf8;">
          <img src="${AgriUI.escapeHtml(modalImg)}" alt="${AgriUI.escapeHtml(p.name)}" style="width:100%; height:240px; object-fit:cover;" onerror="this.onerror=null;this.src='${GENERIC_FARM_IMAGE}';">
        </div>
        <div>
          <div style="display:flex; gap:6px; margin-bottom:8px;">
            <span class="badge badge-grade-${(p.grade || 'b').toLowerCase()}">Grade ${p.grade}</span>
            <span class="badge badge-active">${AgriUI.escapeHtml(p.category)}</span>
          </div>
          <h2 style="font-size:1.6rem; color:var(--dark-green); margin-bottom:8px;">${AgriUI.escapeHtml(p.name)}</h2>
          <p style="color:var(--text); font-size:0.92rem; margin-bottom:14px; line-height:1.45;">
            ${AgriUI.escapeHtml(p.description || 'Premium farm-fresh harvest cultivated and graded under standard agricultural practices.')}
          </p>

          <div style="background:var(--cream); padding:12px 16px; border-radius:var(--radius-sm); border:1px solid var(--border); margin-bottom:16px;">
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="color:var(--muted); font-size:0.85rem;">Farmer</span>
              <strong>${AgriUI.escapeHtml(p.farmerName || 'Verified Producer')} ${p.farmerVerified ? '✓' : ''}</strong>
            </div>
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="color:var(--muted); font-size:0.85rem;">Rating</span>
              <span>${AgriUI.starRating(p.farmerRating, p.farmerRatingCount)}</span>
            </div>
            <div style="display:flex; justify-content:space-between; margin-bottom:6px;">
              <span style="color:var(--muted); font-size:0.85rem;">Location</span>
              <span>${AgriUI.escapeHtml(p.location || 'Maharashtra')}</span>
            </div>
            <div style="display:flex; justify-content:space-between;">
              <span style="color:var(--muted); font-size:0.85rem;">Ready From</span>
              <span>${AgriUI.formatDate(p.availableFrom)}</span>
            </div>
          </div>

          <div style="display:flex; align-items:baseline; justify-content:space-between; margin-bottom:16px;">
            <div style="font-size:1.5rem; font-weight:700; color:var(--dark-green);">${AgriUI.formatINR(p.pricePerKg)} <span style="font-size:0.9rem; font-weight:normal; color:var(--muted);">/ kg</span></div>
            <div style="font-size:0.88rem; color:var(--muted);">Stock: <strong>${AgriUI.formatQty(p.quantityKg)}</strong></div>
          </div>

          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="modal-order-qty">Select Order Quantity (kg)</label>
            <div style="display:flex; gap:10px;">
              <input type="number" id="modal-order-qty" class="form-control" value="50" min="1" max="${p.quantityKg}" style="font-size:1.1rem; font-weight:700;">
              <button type="button" class="btn btn-primary" id="modal-add-cart-btn" style="flex:1;">
                Add to Cart
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    AgriUI.openModal({
      title: `${p.name} — Product Details`,
      contentHtml: modalHtml,
      buttons: [
        { label: 'Close', className: 'btn-secondary', onClick: (close) => close() },
        {
          label: '🛒 Checkout Now',
          className: 'btn-primary',
          onClick: (close) => {
            const qty = Number(document.getElementById('modal-order-qty').value) || 50;
            addToCart(p, qty);
            close();
            window.location.href = '/customer/cart.html';
          },
        },
      ],
    });

    const addBtn = document.getElementById('modal-add-cart-btn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        const qty = Number(document.getElementById('modal-order-qty').value) || 50;
        addToCart(p, qty);
      });
    }
  }

  // Event Listeners for Filters
  searchInput.addEventListener('input', AgriUI.debounce(loadProducts, 350));
  gradeSelect.addEventListener('change', loadProducts);
  locationInput.addEventListener('input', AgriUI.debounce(loadProducts, 400));
  sortSelect.addEventListener('change', loadProducts);

  if (detectLocationBtn && AgriUI.requestCurrentLocation) {
    detectLocationBtn.addEventListener('click', () => {
      detectLocationBtn.disabled = true;
      detectLocationBtn.textContent = '📍 Detecting...';
      AgriUI.requestCurrentLocation({
        onSuccess: () => {
          detectLocationBtn.disabled = false;
          detectLocationBtn.textContent = '✓ Location enabled';
          locationInput.value = 'Nearby farms';
          refreshLocationLabel();
          AgriUI.toast('Real location saved. Showing nearby produce where available.', 'success');
          loadProducts();
        },
        onError: (message) => {
          detectLocationBtn.disabled = false;
          detectLocationBtn.textContent = '📍 Use my current location';
          AgriUI.toast(message, 'warning');
        },
      });
    });
  }

  categoryChips.querySelectorAll('.chip-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      categoryChips.querySelectorAll('.chip-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCategory = btn.dataset.category || '';
      loadProducts();
    });
  });

  // Premium buyers get the real nearby-harvest experience automatically when GPS/profile coordinates exist.
  enableFreshPlusMode().finally(loadProducts);
});
