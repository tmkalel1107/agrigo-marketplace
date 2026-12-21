const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { User, Product, Order, InventoryReservation, Payment, Refund, ProcessedWebhook } = require('../models');
const { setGatewayForTests } = require('../config/razorpay');
const paymentService = require('../services/paymentService');
const { createOrder } = require('../services/orderService');
const { handleWebhook } = require('../routes/paymentRoutes');

let mongod;
let fakeGateway;

function setupFakeGateway() {
  const orders = new Map();
  const payments = new Map();
  const refunds = new Map();

  return {
    isConfigured: () => true,
    getKeyId: () => 'rzp_test_mock_key_id',
    createOrder: async ({ amountPaise, currency = 'INR', receipt, notes = {} }) => {
      const id = `order_fake_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const order = { id, amount: amountPaise, currency, receipt, notes, status: 'created' };
      orders.set(id, order);
      return order;
    },
    fetchOrder: async (id) => orders.get(id) || null,
    fetchPayment: async (id) => payments.get(id) || null,
    fetchPaymentsOfOrder: async (orderId) => {
      const items = Array.from(payments.values()).filter((p) => p.order_id === orderId);
      return { items };
    },
    createRefund: async (paymentId, { amountPaise, notes, receipt } = {}) => {
      const id = `rfnd_fake_${Date.now()}`;
      const refund = { id, payment_id: paymentId, amount: amountPaise, status: 'processed', notes, receipt };
      refunds.set(id, refund);
      return refund;
    },
    fetchRefund: async (id) => refunds.get(id) || null,
    verifyCheckoutSignature: (orderId, paymentId, sig) => {
      return sig === `valid_sig_${orderId}_${paymentId}`;
    },
    verifyWebhookSignature: (rawBody, sig) => {
      return sig === 'valid_webhook_secret_signature';
    },
    _addPayment: (p) => {
      payments.set(p.id, p);
      return p;
    },
    _orders: orders,
    _payments: payments,
  };
}

// Mock request / response helper for invoking handleWebhook directly
function invokeWebhook(rawBody, headers = {}) {
  return new Promise((resolve) => {
    let statusCode = 200;
    let responseBody = null;

    const req = {
      body: rawBody,
      headers: {
        'content-type': 'application/json',
        ...headers,
      },
    };

    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        responseBody = data;
        resolve({ status: statusCode, body: responseBody });
        return this;
      },
    };

    handleWebhook(req, res).catch((err) => {
      resolve({ status: 500, error: err });
    });
  });
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  fakeGateway = setupFakeGateway();
  setGatewayForTests(fakeGateway);
});

test.after(async () => {
  setGatewayForTests(null);
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  await User.deleteMany({});
  await Product.deleteMany({});
  await Order.deleteMany({});
  await InventoryReservation.deleteMany({});
  await Payment.deleteMany({});
  await Refund.deleteMany({});
  await ProcessedWebhook.deleteMany({});
  fakeGateway._orders.clear();
  fakeGateway._payments.clear();
});

async function setupTestOrder(quantityKg = 20, pricePerKg = 25) {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Kisan',
    lastName: 'Kumar',
    email: `farmer_${Date.now()}_${Math.random()}@agri.test`,
    mobile: '9876543210',
    passwordHash: 'hash',
    status: 'active',
  });

  const buyer = await User.create({
    role: 'buyer',
    firstName: 'Anita',
    lastName: 'Buyer',
    email: `anita_${Date.now()}_${Math.random()}@test.com`,
    mobile: '9876543211',
    passwordHash: 'hash',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Rice Basmati',
    category: 'grains',
    quantityKg: 200,
    pricePerKg,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Delhi',
    items: [{ productId: product._id.toString(), quantityKg }],
  });

  return { farmer, buyer, product, orderResult };
}

test('webhook with bad or missing signature is rejected with 400', async () => {
  const payload = JSON.stringify({ event: 'payment.captured' });
  const rawBuffer = Buffer.from(payload, 'utf8');

  // A. Missing signature
  const res1 = await invokeWebhook(rawBuffer, {});
  assert.strictEqual(res1.status, 400);
  assert.strictEqual(res1.body.success, false);

  // B. Bad signature
  const res2 = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'wrong_sig_value',
  });
  assert.strictEqual(res2.status, 400);
  assert.strictEqual(res2.body.success, false);
});

test('webhook duplicate event id deduplication has no second effect', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 20); // 20000 paise

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_wh_dedupe'
  );

  const fakePaymentId = 'pay_wh_dedupe_123';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 20000,
    currency: 'INR',
    status: 'captured',
    method: 'netbanking',
  });

  const eventPayload = {
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: fakePaymentId,
          order_id: paymentData.gatewayOrderId,
          amount: 20000,
          currency: 'INR',
          status: 'captured',
          method: 'netbanking',
        },
      },
    },
  };

  const rawBuffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');
  const eventId = 'evt_test_dedupe_999';

  // First arrival
  const res1 = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': eventId,
  });
  assert.strictEqual(res1.status, 200);
  assert.strictEqual(res1.body.success, true);
  assert.strictEqual(res1.body.duplicate, undefined);

  // Check order is paid
  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.paymentStatus, 'paid');
  assert.strictEqual(order.status, 'pending');

  // Second arrival with exact same eventId
  const res2 = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': eventId,
  });
  assert.strictEqual(res2.status, 200);
  assert.strictEqual(res2.body.success, true);
  assert.strictEqual(res2.body.duplicate, true);

  // Ensure processed webhook record exists once
  const webhookRecord = await ProcessedWebhook.find({ eventId });
  assert.strictEqual(webhookRecord.length, 1);
});

test('webhook arriving before browser verify -> order marked paid, then browser verify is a no-op', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 50); // 50000 paise

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_wh_first'
  );

  const fakePaymentId = 'pay_wh_first_456';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 50000,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });

  // 1. Webhook arrives first
  const eventPayload = {
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: fakePaymentId,
          order_id: paymentData.gatewayOrderId,
          amount: 50000,
          currency: 'INR',
          status: 'captured',
          method: 'upi',
        },
      },
    },
  };
  const rawBuffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');

  const whRes = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': 'evt_wh_first_1',
  });
  assert.strictEqual(whRes.status, 200);

  const orderAfterWh = await Order.findById(orderResult.orderId);
  assert.strictEqual(orderAfterWh.paymentStatus, 'paid');
  assert.strictEqual(orderAfterWh.status, 'pending');

  const paymentAfterWh = await Payment.findOne({ gatewayOrderId: paymentData.gatewayOrderId });
  assert.strictEqual(paymentAfterWh.status, 'captured');

  // 2. Buyer browser checkout verification arrives afterwards
  const verifyResult = await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: fakePaymentId,
    razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_${fakePaymentId}`,
  });

  assert.strictEqual(verifyResult.success, true);
  assert.strictEqual(verifyResult.status, 'paid');

  // DB state unchanged
  const orderFinal = await Order.findById(orderResult.orderId);
  assert.strictEqual(orderFinal.paymentStatus, 'paid');
  assert.strictEqual(orderFinal.status, 'pending');
});

test('browser verify arriving before webhook -> marked paid, then webhook is a clean no-op', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 40); // 40000 paise

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_browser_first'
  );

  const fakePaymentId = 'pay_browser_first_789';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 40000,
    currency: 'INR',
    status: 'captured',
    method: 'card',
  });

  // 1. Browser verify arrives first
  const verifyResult = await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: fakePaymentId,
    razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_${fakePaymentId}`,
  });
  assert.strictEqual(verifyResult.success, true);
  assert.strictEqual(verifyResult.status, 'paid');

  // 2. Webhook arrives afterwards
  const eventPayload = {
    event: 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: fakePaymentId,
          order_id: paymentData.gatewayOrderId,
          amount: 40000,
          currency: 'INR',
          status: 'captured',
          method: 'card',
        },
      },
    },
  };
  const rawBuffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');

  const whRes = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': 'evt_browser_first_2',
  });
  assert.strictEqual(whRes.status, 200);

  const orderFinal = await Order.findById(orderResult.orderId);
  assert.strictEqual(orderFinal.paymentStatus, 'paid');
  assert.strictEqual(orderFinal.status, 'pending');
});

test('order.paid webhook marks order paid and captures payment', async () => {
  const { buyer, orderResult } = await setupTestOrder(5, 100); // 50000 paise

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_order_paid_event'
  );

  const fakePaymentId = 'pay_order_paid_111';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 50000,
    currency: 'INR',
    status: 'captured',
    method: 'wallet',
  });

  const eventPayload = {
    event: 'order.paid',
    payload: {
      order: {
        entity: {
          id: paymentData.gatewayOrderId,
          amount: 50000,
          currency: 'INR',
          status: 'paid',
        },
      },
      payment: {
        entity: {
          id: fakePaymentId,
          order_id: paymentData.gatewayOrderId,
          amount: 50000,
          currency: 'INR',
          status: 'captured',
          method: 'wallet',
        },
      },
    },
  };
  const rawBuffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');

  const whRes = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': 'evt_order_paid_111',
  });
  assert.strictEqual(whRes.status, 200);

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.paymentStatus, 'paid');
  assert.strictEqual(order.status, 'pending');
});

test('payment.authorized webhook marks payment authorized without marking order paid', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 20);

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_auth_event'
  );

  const eventPayload = {
    event: 'payment.authorized',
    payload: {
      payment: {
        entity: {
          id: 'pay_auth_only_999',
          order_id: paymentData.gatewayOrderId,
          amount: 20000,
          currency: 'INR',
          status: 'authorized',
          method: 'card',
        },
      },
    },
  };
  const rawBuffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');

  const whRes = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': 'evt_auth_only_999',
  });
  assert.strictEqual(whRes.status, 200);

  const payment = await Payment.findOne({ gatewayOrderId: paymentData.gatewayOrderId });
  assert.strictEqual(payment.status, 'authorized');
  assert.strictEqual(payment.gatewayPaymentId, 'pay_auth_only_999');

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.paymentStatus, 'processing');
  assert.strictEqual(order.status, 'awaiting_payment');
});

test('payment.failed webhook marks payment failed while leaving order awaiting_payment for retry', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 20);

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_failed_event'
  );

  const eventPayload = {
    event: 'payment.failed',
    payload: {
      payment: {
        entity: {
          id: 'pay_fail_888',
          order_id: paymentData.gatewayOrderId,
          amount: 20000,
          currency: 'INR',
          status: 'failed',
          error_code: 'BAD_REQUEST_ERROR',
          error_description: 'Payment was declined by bank',
        },
      },
    },
  };
  const rawBuffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');

  const whRes = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': 'evt_fail_888',
  });
  assert.strictEqual(whRes.status, 200);

  const payment = await Payment.findOne({ gatewayOrderId: paymentData.gatewayOrderId });
  assert.strictEqual(payment.status, 'failed');
  assert.strictEqual(payment.failureCode, 'BAD_REQUEST_ERROR');
  assert.strictEqual(payment.failureDescription, 'Payment was declined by bank');

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.status, 'awaiting_payment');
});

test('unknown webhook event returns 200 cleanly without throwing', async () => {
  const eventPayload = {
    event: 'subscription.charged',
    payload: { some: 'data' },
  };
  const rawBuffer = Buffer.from(JSON.stringify(eventPayload), 'utf8');

  const whRes = await invokeWebhook(rawBuffer, {
    'x-razorpay-signature': 'valid_webhook_secret_signature',
    'x-razorpay-event-id': 'evt_unknown_777',
  });
  assert.strictEqual(whRes.status, 200);
  assert.strictEqual(whRes.body.success, true);
});
