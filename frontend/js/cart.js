/* AgriGo - Shared Cart Management */
(function () {
  'use strict';

  const STORAGE_KEY = 'agrigo_cart';

  const AgriCart = {
    get() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      } catch (e) {
        console.error('Failed to parse cart', e);
        return [];
      }
    },

    save(cart) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
        window.dispatchEvent(new CustomEvent('agrigo_cart_updated', { detail: { cart } }));
      } catch (e) {
        console.error('Failed to save cart', e);
      }
    },

    clear() {
      localStorage.removeItem(STORAGE_KEY);
      window.dispatchEvent(new CustomEvent('agrigo_cart_updated', { detail: { cart: [] } }));
    },

    add(product, qty = 1) {
      const cart = this.get();
      const existing = cart.find(it => it.productId === (product.id || product._id));
      const maxAvailable = Number(product.quantityKg || product.availableKg || 99999);

      if (existing) {
        const target = existing.quantityKg + Number(qty);
        if (target > maxAvailable) {
          existing.quantityKg = maxAvailable;
          this.save(cart);
          return { success: false, message: `Only ${maxAvailable} kg available in stock`, cart };
        }
        existing.quantityKg = target;
      } else {
        const addedQty = Math.min(Number(qty), maxAvailable);
        cart.push({
          productId: product.id || product._id,
          name: product.name,
          category: product.category || 'Produce',
          pricePerKg: Number(product.pricePerKg || 0),
          grade: product.grade || 'B',
          imageUrl: product.imageUrl || 'https://images.unsplash.com/photo-1501004318641-b39e6451bec6?auto=format&fit=crop&w=1200&q=80',
          farmerName: product.farmerName || 'Verified Producer',
          farmerId: product.farmerId || product.farmer,
          location: product.location || 'Local Farm',
          availableKg: maxAvailable,
          quantityKg: addedQty,
        });
      }

      this.save(cart);
      return { success: true, cart };
    },

    updateQty(productId, qty) {
      const cart = this.get();
      const item = cart.find(it => it.productId === productId);
      if (!item) return cart;

      const num = Number(qty);
      if (num <= 0) {
        return this.remove(productId);
      }

      item.quantityKg = num;
      this.save(cart);
      return cart;
    },

    remove(productId) {
      let cart = this.get();
      cart = cart.filter(it => it.productId !== productId);
      this.save(cart);
      return cart;
    },

    count() {
      return this.get().reduce((sum, it) => sum + (Number(it.quantityKg) || 0), 0);
    },

    lineCount() {
      return this.get().length;
    },

    subtotal() {
      return this.get().reduce((sum, it) => sum + (Number(it.pricePerKg || 0) * Number(it.quantityKg || 0)), 0);
    }
  };

  window.AgriCart = AgriCart;
})();
