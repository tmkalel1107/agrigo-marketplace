/* AgriGo - Shared Razorpay Payment Client
   Exposes window.AgriPay with startCheckout, pollPaymentStatus, and loadRazorpayScript.
   Flow:
   1. Requests /api/orders/:id/payments with idempotencyKey.
   2. Loads https://checkout.razorpay.com/v1/checkout.js on demand.
   3. Opens Razorpay modal with server order ID, amount, and user prefill.
   4. On success callback, POSTs to /api/payments/verify.
   5. Polls /api/orders/:id/payment-status every 2s until paid/failed.
   6. Handles modal dismissal, declined cards, and network timeouts cleanly. */
(function () {
  let rzpScriptPromise = null;
  const inFlightCheckouts = new Map(); // orderId -> { idempotencyKey, promise }
  const orderIdempotencyKeys = new Map(); // orderId -> idempotencyKey

  /**
   * Lazily loads Razorpay checkout SDK script once
   */
  function loadRazorpayScript() {
    if (window.Razorpay) return Promise.resolve(window.Razorpay);
    if (rzpScriptPromise) return rzpScriptPromise;

    rzpScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => {
        if (window.Razorpay) {
          resolve(window.Razorpay);
        } else {
          reject(new Error('Razorpay SDK failed to initialize'));
        }
      };
      script.onerror = () => {
        rzpScriptPromise = null;
        reject(new Error('Failed to load Razorpay payment gateway script. Please verify your internet connection.'));
      };
      document.head.appendChild(script);
    });

    return rzpScriptPromise;
  }

  function getIdempotencyKey(orderId) {
    if (!orderIdempotencyKeys.has(orderId)) {
      orderIdempotencyKeys.set(orderId, `idem_${orderId}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`);
    }
    return orderIdempotencyKeys.get(orderId);
  }

  const inFlightMembership = new Map();

  async function pollMembershipStatus(callbacks = {}) {
    const maxAttempts = 15;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const result = await AgriGo.api.get('/membership/me');
      const status = result.membership?.status;
      if (result.membership?.isPremium || ['cancelled', 'halted', 'failed', 'completed', 'expired'].includes(status)) {
        return result.membership;
      }
      if (callbacks.onPending) callbacks.onPending('Confirming your membership with Razorpay...');
      if (attempt < maxAttempts) await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    return (await AgriGo.api.get('/membership/me')).membership;
  }

  /** Start a Razorpay recurring membership subscription. */
  async function startSubscription(planKey, callbacks = {}) {
    if (!planKey) throw new Error('Membership plan is required');
    if (inFlightMembership.has(planKey)) return inFlightMembership.get(planKey);

    const checkoutPromise = (async () => {
      try {
        if (callbacks.onPending) callbacks.onPending('Preparing your secure membership checkout...');
        const [RazorpaySdk, init] = await Promise.all([
          loadRazorpayScript(),
          AgriGo.api.post('/membership/subscribe', { planKey }),
        ]);

        if (!init.keyId || !init.gatewaySubscriptionId) {
          throw new Error('Could not create the membership subscription.');
        }

        const currentUser = AgriGo.Auth.user || {};
        const prefillName = [currentUser.firstName, currentUser.lastName].filter(Boolean).join(' ').trim();

        return new Promise((resolve) => {
          let finished = false;
          const finish = (result) => {
            if (finished) return;
            finished = true;
            inFlightMembership.delete(planKey);
            resolve(result);
          };

          const options = {
            key: init.keyId,
            subscription_id: init.gatewaySubscriptionId,
            name: 'AgriGo Membership',
            description: `${init.plan?.name || 'Premium'} monthly membership`,
            image: `${window.location.origin}/agrigo-logo.svg`,
            prefill: {
              name: prefillName || undefined,
              email: currentUser.email || undefined,
              contact: currentUser.mobile || undefined,
            },
            theme: { color: '#315C32' },
            modal: {
              ondismiss: () => {
                if (!finished) {
                  if (callbacks.onDismiss) callbacks.onDismiss();
                  finish({ status: 'dismissed' });
                }
              },
            },
            handler: async (response) => {
              if (finished) return;
              try {
                if (callbacks.onPending) callbacks.onPending('Payment submitted. Verifying membership securely...');
                const verifyResult = await AgriGo.api.post('/membership/verify', {
                  subscriptionId: init.gatewaySubscriptionId,
                  razorpay_subscription_id: response.razorpay_subscription_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                });
                const membership = verifyResult.membership?.isPremium
                  ? verifyResult.membership
                  : await pollMembershipStatus(callbacks);
                if (membership?.isPremium) {
                  if (callbacks.onSuccess) callbacks.onSuccess(membership);
                  finish({ status: 'success', membership });
                } else {
                  const err = new Error('Payment received; membership activation is still being confirmed. Refresh in a moment.');
                  if (callbacks.onFailure) callbacks.onFailure(err, membership);
                  finish({ status: 'pending', error: err, membership });
                }
              } catch (err) {
                if (callbacks.onFailure) callbacks.onFailure(err);
                finish({ status: 'failed', error: err });
              }
            },
          };

          const rzpInstance = new RazorpaySdk(options);
          rzpInstance.on('payment.failed', (failureData) => {
            const description = failureData?.error?.description || 'Membership payment was declined.';
            const err = new Error(description);
            if (callbacks.onFailure) callbacks.onFailure(err);
          });
          rzpInstance.open();
        });
      } catch (err) {
        inFlightMembership.delete(planKey);
        if (callbacks.onFailure) callbacks.onFailure(err);
        throw err;
      }
    })();

    inFlightMembership.set(planKey, checkoutPromise);
    return checkoutPromise;
  }

  /**
   * Polls /api/orders/:id/payment-status every 2s (up to 30s)
   */
  async function pollPaymentStatus(orderId, callbacks = {}, initialError = null) {
    const maxAttempts = 15;
    const intervalMs = 2000;
    let attempts = 0;

    const poll = async () => {
      attempts++;
      try {
        const res = await AgriGo.api.get(`/orders/${orderId}/payment-status`);
        if (res.paymentStatus === 'paid') {
          orderIdempotencyKeys.delete(orderId);
          if (callbacks.onSuccess) callbacks.onSuccess(res);
          return res;
        }
        if (res.paymentStatus === 'failed' || res.payment?.status === 'failed' || res.orderStatus === 'cancelled') {
          orderIdempotencyKeys.delete(orderId);
          const err = new Error(res.failureDescription || res.cancelReason || 'Payment attempt failed');
          if (callbacks.onFailure) callbacks.onFailure(err, res);
          return res;
        }

        if (attempts < maxAttempts) {
          if (callbacks.onPending) callbacks.onPending('Verifying payment confirmation with gateway...', res);
          await new Promise((r) => setTimeout(r, intervalMs));
          return poll();
        } else {
          // Max attempts reached
          if (initialError) {
            if (callbacks.onFailure) callbacks.onFailure(initialError, res);
          } else {
            if (callbacks.onPending) {
              callbacks.onPending('Payment verification is taking longer than expected. Please refresh this page.', res);
            }
          }
          return res;
        }
      } catch (err) {
        if (attempts < maxAttempts) {
          await new Promise((r) => setTimeout(r, intervalMs));
          return poll();
        }
        if (callbacks.onFailure) callbacks.onFailure(initialError || err);
        throw err;
      }
    };

    return poll();
  }

  /**
   * Main checkout entry point
   * @param {string} orderId
   * @param {Object} callbacks { onSuccess, onFailure, onPending, onDismiss }
   */
  async function startCheckout(orderId, callbacks = {}) {
    if (!orderId) throw new Error('Order ID is required for checkout');

    // Double-click protection: if a checkout is in flight for this order, reuse the active promise
    if (inFlightCheckouts.has(orderId)) {
      console.warn('Checkout is already active for order', orderId, '- ignoring duplicate request');
      return inFlightCheckouts.get(orderId).promise;
    }

    const idempotencyKey = getIdempotencyKey(orderId);

    const checkoutPromise = (async () => {
      try {
        if (callbacks.onPending) callbacks.onPending('Initializing secure payment session...');

        // 1. Fetch payment intent from server and load Razorpay script
        const [RazorpaySdk, paymentInitRes] = await Promise.all([
          loadRazorpayScript(),
          AgriGo.api.post(`/orders/${orderId}/payments`, { idempotencyKey }),
        ]);

        const { keyId, gatewayOrderId, amountPaise, currency } = paymentInitRes;
        if (!keyId || !gatewayOrderId) {
          throw new Error('Could not create gateway payment order.');
        }

        // Calculate remaining seconds with server-time offset for modal timeout
        const serverTimeOffset = paymentInitRes.serverTime ? (new Date(paymentInitRes.serverTime).getTime() - Date.now()) : 0;
        const dueTime = (paymentInitRes.expiresAt || paymentInitRes.paymentDueBy) ? new Date(paymentInitRes.expiresAt || paymentInitRes.paymentDueBy).getTime() : 0;
        const remainingSec = dueTime ? Math.max(0, Math.floor((dueTime - (Date.now() + serverTimeOffset)) / 1000)) : 0;

        // Prefill details from authenticated session
        const currentUser = AgriGo.Auth.user || {};
        const prefillName = [currentUser.firstName, currentUser.lastName].filter(Boolean).join(' ').trim();

        // 2. Open Razorpay modal
        return new Promise((resolve) => {
          let hasHandledOutcome = false;
          let lastFailureError = null;

          const options = {
            key: keyId,
            amount: amountPaise,
            currency: currency || 'INR',
            name: 'AgriGo Marketplace',
            description: `Payment for Order #${orderId.slice(-6).toUpperCase()}`,
            order_id: gatewayOrderId,
            prefill: {
              name: prefillName || undefined,
              email: currentUser.email || undefined,
              contact: currentUser.mobile || undefined,
            },
            theme: {
              color: '#315C32', // AgriGo Forest Green
            },
            modal: {
              ondismiss: function () {
                if (!hasHandledOutcome) {
                  hasHandledOutcome = true;
                  inFlightCheckouts.delete(orderId);
                  orderIdempotencyKeys.delete(orderId);
                  if (lastFailureError) {
                    if (callbacks.onFailure) callbacks.onFailure(lastFailureError);
                    resolve({ status: 'failed', error: lastFailureError });
                  } else {
                    if (callbacks.onDismiss) callbacks.onDismiss();
                    resolve({ status: 'dismissed' });
                  }
                }
              },
            },
            handler: async function (response) {
              if (hasHandledOutcome) return;
              hasHandledOutcome = true;
              lastFailureError = null;

              if (callbacks.onPending) callbacks.onPending('Payment submitted. Verifying with gateway...');

              try {
                // Server-side verification
                const verifyRes = await AgriGo.api.post('/payments/verify', {
                  orderId,
                  razorpay_order_id: response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature: response.razorpay_signature,
                });

                // Poll status for final confirmation
                await pollPaymentStatus(orderId, callbacks);
                orderIdempotencyKeys.delete(orderId);
                resolve({ status: 'success', data: verifyRes });
              } catch (verifyErr) {
                console.warn('Verification request failed, falling back to authoritative status polling:', verifyErr);
                try {
                  await pollPaymentStatus(orderId, callbacks, verifyErr);
                  resolve({ status: 'polling_fallback' });
                } catch (pollErr) {
                  orderIdempotencyKeys.delete(orderId);
                  if (callbacks.onFailure) callbacks.onFailure(verifyErr);
                  resolve({ status: 'failed', error: verifyErr });
                }
              } finally {
                inFlightCheckouts.delete(orderId);
              }
            },
          };

          if (remainingSec > 0) {
            options.timeout = remainingSec;
          }

          const rzpInstance = new RazorpaySdk(options);

          rzpInstance.on('payment.failed', function (failureData) {
            // Keep modal retryable: record error without setting hasHandledOutcome
            const errDescription = failureData?.error?.description || 'Payment was declined by payment gateway or bank.';
            const err = new Error(errDescription);
            err.code = failureData?.error?.code;
            lastFailureError = err;
            orderIdempotencyKeys.delete(orderId);
            if (callbacks.onPending) callbacks.onPending(`Payment declined: ${errDescription}. You can try another payment method.`);
          });

          rzpInstance.open();
        });
      } catch (err) {
        inFlightCheckouts.delete(orderId);
        orderIdempotencyKeys.delete(orderId);
        if (callbacks.onFailure) callbacks.onFailure(err);
        throw err;
      }
    })();

    inFlightCheckouts.set(orderId, { idempotencyKey, promise: checkoutPromise });
    return checkoutPromise;
  }

  window.AgriPay = {
    startCheckout,
    startSubscription,
    pollMembershipStatus,
    pollPaymentStatus,
    loadRazorpayScript,
  };
})();
