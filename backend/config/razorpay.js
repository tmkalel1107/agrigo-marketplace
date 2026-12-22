const crypto = require('crypto');
const Razorpay = require('razorpay');
const { HttpError } = require('../utils/errors');

let testGateway = null;

function safeTimingCompare(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyCheckoutSignature(orderId, paymentId, signature, secret) {
  if (!orderId || !paymentId || !signature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  return safeTimingCompare(expected, signature);
}

function verifyWebhookSignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const expected = crypto
    .createHmac('sha256', secret)
    .update(body)
    .digest('hex');
  return safeTimingCompare(expected, signature);
}

function verifySubscriptionSignature(paymentId, subscriptionId, signature, secret) {
  if (!paymentId || !subscriptionId || !signature || !secret) return false;
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${paymentId}|${subscriptionId}`)
    .digest('hex');
  return safeTimingCompare(expected, signature);
}

function getGateway() {
  if (testGateway) {
    return testGateway;
  }

  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (!keyId || !keySecret) {
    return {
      isConfigured: () => false,
      getKeyId: () => null,
      createOrder: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      fetchOrder: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      fetchPayment: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      fetchPaymentsOfOrder: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      createRefund: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      fetchRefund: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      createPlan: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      createSubscription: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      fetchSubscription: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      cancelSubscription: async () => { throw new HttpError(503, 'Payment gateway is not configured'); },
      verifyCheckoutSignature: () => false,
      verifyWebhookSignature: () => false,
      verifySubscriptionSignature: () => false,
    };
  }

  async function wrapCall(fn, actionName) {
    try {
      return await fn();
    } catch (err) {
      const desc = err?.error?.description || err?.message || 'Payment gateway operation failed';
      const code = err?.error?.code || 'GATEWAY_ERROR';
      const status = (err?.statusCode === 400 || err?.error?.code === 'BAD_REQUEST_ERROR') ? 400 : 502;
      console.error(`[Razorpay ${actionName}] ${code}: ${desc}`);
      throw new HttpError(status, `Payment gateway: ${desc}`);
    }
  }

  const instance = new Razorpay({ key_id: keyId, key_secret: keySecret });
  const isLiveMode = keyId.startsWith('rzp_live_');
  if (process.env.NODE_ENV === 'production' && !isLiveMode) {
    console.warn('[Razorpay] Production is using test keys. Switch RAZORPAY_KEY_ID/SECRET to Live mode before accepting real payments.');
  }

  return {
    isConfigured: () => true,
    isLiveMode: () => isLiveMode,
    getKeyId: () => keyId,
    createOrder: async ({ amountPaise, currency = 'INR', receipt, notes = {} }) => {
      return wrapCall(() => instance.orders.create({
        amount: Math.round(Number(amountPaise)),
        currency,
        receipt,
        notes,
        payment_capture: 1,
      }), 'createOrder');
    },
    fetchOrder: async (id) => wrapCall(() => instance.orders.fetch(id), 'fetchOrder'),
    fetchPayment: async (id) => wrapCall(() => instance.payments.fetch(id), 'fetchPayment'),
    fetchPaymentsOfOrder: async (id) => wrapCall(() => instance.orders.fetchPayments(id), 'fetchPaymentsOfOrder'),
    createPlan: async (payload) => wrapCall(() => instance.plans.create(payload), 'createPlan'),
    createSubscription: async (payload) => wrapCall(() => instance.subscriptions.create(payload), 'createSubscription'),
    fetchSubscription: async (id) => wrapCall(() => instance.subscriptions.fetch(id), 'fetchSubscription'),
    cancelSubscription: async (id, cancelAtCycleEnd = false) => wrapCall(
      () => instance.subscriptions.cancel(id, Boolean(cancelAtCycleEnd)),
      'cancelSubscription'
    ),
    capturePayment: async (paymentId, amountPaise, currency = 'INR') => {
      return wrapCall(() => instance.payments.capture(paymentId, Math.round(Number(amountPaise)), currency), 'capturePayment');
    },
    createRefund: async (paymentId, { amountPaise, notes = {}, receipt } = {}) => {
      const payload = { notes };
      if (amountPaise) payload.amount = Math.round(Number(amountPaise));
      if (receipt) payload.receipt = receipt;
      return wrapCall(() => instance.payments.refund(paymentId, payload), 'createRefund');
    },
    fetchRefund: async (id) => wrapCall(() => instance.refunds.fetch(id), 'fetchRefund'),
    verifyCheckoutSignature: (orderId, paymentId, sig) => verifyCheckoutSignature(orderId, paymentId, sig, keySecret),
    verifyWebhookSignature: (rawBody, sig) => verifyWebhookSignature(rawBody, sig, webhookSecret),
    verifySubscriptionSignature: (paymentId, subscriptionId, sig) => verifySubscriptionSignature(paymentId, subscriptionId, sig, keySecret),
  };
}

function setGatewayForTests(fake) {
  testGateway = fake;
}

module.exports = {
  getGateway,
  setGatewayForTests,
  verifyCheckoutSignature,
  verifyWebhookSignature,
  verifySubscriptionSignature,
  safeTimingCompare,
};
