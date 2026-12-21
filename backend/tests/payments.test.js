const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { User, Product, Order, InventoryReservation, Payment, Refund } = require('../models');
const { setGatewayForTests, getGateway } = require('../config/razorpay');
const paymentService = require('../services/paymentService');
const { createOrder } = require('../services/orderService');
const orderController = require('../controllers/orderController');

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
      return sig === 'valid_webhook_signature';
    },
    _addPayment: (p) => {
      payments.set(p.id, p);
      return p;
    },
    _orders: orders,
    _payments: payments,
  };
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
  fakeGateway._orders.clear();
  fakeGateway._payments.clear();
});

async function setupTestOrder(quantityKg = 50, pricePerKg = 20) {
  const farmer = await User.create({
    role: 'farmer',
    firstName: 'Ramu',
    lastName: 'Farmer',
    email: `ramu_${Date.now()}@farm.test`,
    mobile: '9876543210',
    passwordHash: 'hash',
    status: 'active',
  });

  const buyer = await User.create({
    role: 'buyer',
    firstName: 'Priya',
    lastName: 'Buyer',
    email: `priya_${Date.now()}@test.com`,
    mobile: '9876543211',
    passwordHash: 'hash',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Wheat Grain',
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
    deliveryAddress: 'Pune',
    items: [{ productId: product._id.toString(), quantityKg }],
  });

  return { farmer, buyer, product, orderResult };
}

test('valid payment verified once and replayed verify is an idempotent no-op', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 30); // 10 kg @ 30 = 300 INR = 30000 paise

  // 1. Create payment
  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_key_test_1'
  );

  assert.strictEqual(paymentData.amountPaise, 30000);
  assert.ok(paymentData.gatewayOrderId);
  assert.strictEqual(paymentData.keyId, 'rzp_test_mock_key_id');

  // Register fake captured payment in fake gateway
  const fakePaymentId = 'pay_fake_12345';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 30000,
    currency: 'INR',
    status: 'captured',
    method: 'upi',
  });

  const validSig = `valid_sig_${paymentData.gatewayOrderId}_${fakePaymentId}`;

  // 2. Verify checkout
  const verifyResult = await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: fakePaymentId,
    razorpay_signature: validSig,
  });

  assert.strictEqual(verifyResult.success, true);
  assert.strictEqual(verifyResult.status, 'paid');

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.status, 'pending', 'Order moved to pending (paid, awaiting farmer)');
  assert.strictEqual(order.paymentStatus, 'paid');
  assert.strictEqual(order.paidAmountPaise, 30000);

  const paymentDoc = await Payment.findOne({ gatewayOrderId: paymentData.gatewayOrderId });
  assert.strictEqual(paymentDoc.status, 'captured');
  assert.strictEqual(paymentDoc.method, 'upi');

  // 3. Replay verify: must be a safe idempotent no-op without duplicating delivery legs or side effects
  const replayResult = await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: fakePaymentId,
    razorpay_signature: validSig,
  });

  assert.strictEqual(replayResult.success, true);
  assert.strictEqual(replayResult.status, 'paid');
});

test('wrong signature, wrong amount, wrong currency, wrong gateway order id, other user order -> rejected', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 20); // 200 INR = 20000 paise

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_key_sec_checks'
  );

  const fakePaymentId = 'pay_fake_sec_check';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 20000,
    currency: 'INR',
    status: 'captured',
  });

  // A. Wrong signature
  await assert.rejects(
    () => paymentService.verifyCheckout({
      userId: buyer._id.toString(),
      orderId: orderResult.orderId,
      razorpay_order_id: paymentData.gatewayOrderId,
      razorpay_payment_id: fakePaymentId,
      razorpay_signature: 'invalid_signature_xyz',
    }),
    { status: 400 }
  );

  // B. Wrong amount on gateway
  fakeGateway._addPayment({
    id: 'pay_wrong_amt',
    order_id: paymentData.gatewayOrderId,
    amount: 5000, // Expected 20000
    currency: 'INR',
    status: 'captured',
  });
  await assert.rejects(
    () => paymentService.verifyCheckout({
      userId: buyer._id.toString(),
      orderId: orderResult.orderId,
      razorpay_order_id: paymentData.gatewayOrderId,
      razorpay_payment_id: 'pay_wrong_amt',
      razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_pay_wrong_amt`,
    }),
    { status: 400 }
  );

  // C. Wrong currency on gateway
  fakeGateway._addPayment({
    id: 'pay_wrong_curr',
    order_id: paymentData.gatewayOrderId,
    amount: 20000,
    currency: 'USD',
    status: 'captured',
  });
  await assert.rejects(
    () => paymentService.verifyCheckout({
      userId: buyer._id.toString(),
      orderId: orderResult.orderId,
      razorpay_order_id: paymentData.gatewayOrderId,
      razorpay_payment_id: 'pay_wrong_curr',
      razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_pay_wrong_curr`,
    }),
    { status: 400 }
  );

  // D. Wrong gateway order id
  await assert.rejects(
    () => paymentService.verifyCheckout({
      userId: buyer._id.toString(),
      orderId: orderResult.orderId,
      razorpay_order_id: 'order_some_other_order_id',
      razorpay_payment_id: fakePaymentId,
      razorpay_signature: `valid_sig_order_some_other_order_id_${fakePaymentId}`,
    }),
    { status: 404 }
  );

  // E. Other user's order
  const impostor = await User.create({
    role: 'buyer',
    firstName: 'Impostor',
    lastName: 'User',
    email: 'impostor@test.com',
    mobile: '9876543299',
    passwordHash: 'hash',
    status: 'active',
  });
  await assert.rejects(
    () => paymentService.verifyCheckout({
      userId: impostor._id.toString(),
      orderId: orderResult.orderId,
      razorpay_order_id: paymentData.gatewayOrderId,
      razorpay_payment_id: fakePaymentId,
      razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_${fakePaymentId}`,
    }),
    { status: 403 }
  );
});

test('authorized-but-not-captured does not mark order as paid', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 20);

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_auth_only'
  );

  const fakePaymentId = 'pay_auth_only_id';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 20000,
    currency: 'INR',
    status: 'authorized', // Not captured yet
  });

  const res = await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: fakePaymentId,
    razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_${fakePaymentId}`,
  });

  assert.strictEqual(res.status, 'processing');

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.status, 'awaiting_payment', 'Order must remain awaiting_payment when authorized but not captured');
  assert.strictEqual(order.paymentStatus, 'processing');
});

test('payment after reservation expiry: re-reserve success path vs refund-requested path', async () => {
  // Scenario A: Late payment where inventory is still available -> Re-reserve succeeds
  const { buyer, product, orderResult } = await setupTestOrder(10, 20);

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    'idem_late_pay_1'
  );

  // Expire and release reservation manually
  await InventoryReservation.updateOne(
    { _id: orderResult.reservationId },
    { $set: { status: 'released', expiresAt: new Date(Date.now() - 5000) } }
  );
  // Restore product stock back
  await Product.updateOne({ _id: product._id }, { $inc: { quantityKg: 10 } });

  const fakePaymentId = 'pay_late_1';
  fakeGateway._addPayment({
    id: fakePaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: 20000,
    currency: 'INR',
    status: 'captured',
  });

  // Late verification -> re-reserve succeeds because 200 kg is available
  const result = await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: fakePaymentId,
    razorpay_signature: `valid_sig_${paymentData.gatewayOrderId}_${fakePaymentId}`,
  });

  assert.strictEqual(result.status, 'paid');
  const updatedOrder = await Order.findById(orderResult.orderId);
  assert.strictEqual(updatedOrder.paymentStatus, 'paid');
  assert.strictEqual(updatedOrder.status, 'pending');

  // Scenario B: Late payment where inventory was completely bought out -> Refund requested
  const { buyer: buyer2, product: prod2, orderResult: orderResult2 } = await setupTestOrder(10, 20);

  const paymentData2 = await paymentService.createPaymentForOrder(
    { id: buyer2._id.toString(), role: 'buyer' },
    orderResult2.orderId,
    'idem_late_pay_2'
  );

  // Expire reservation and reduce product stock to 0
  await InventoryReservation.updateOne(
    { _id: orderResult2.reservationId },
    { $set: { status: 'released', expiresAt: new Date(Date.now() - 5000) } }
  );
  await Product.updateOne({ _id: prod2._id }, { $set: { quantityKg: 0, status: 'sold_out' } });

  const fakePaymentId2 = 'pay_late_2';
  fakeGateway._addPayment({
    id: fakePaymentId2,
    order_id: paymentData2.gatewayOrderId,
    amount: 20000,
    currency: 'INR',
    status: 'captured',
  });

  // Late verification -> cannot re-reserve stock -> sets refund_pending and creates Refund
  await paymentService.verifyCheckout({
    userId: buyer2._id.toString(),
    orderId: orderResult2.orderId,
    razorpay_order_id: paymentData2.gatewayOrderId,
    razorpay_payment_id: fakePaymentId2,
    razorpay_signature: `valid_sig_${paymentData2.gatewayOrderId}_${fakePaymentId2}`,
  });

  const order2 = await Order.findById(orderResult2.orderId);
  assert.strictEqual(order2.paymentStatus, 'refund_pending');

  const refund = await Refund.findOne({ order: orderResult2.orderId });
  assert.ok(refund);
  assert.ok(['requested', 'processing'].includes(refund.status), 'Refund should be requested or processing');
  assert.strictEqual(refund.amountPaise, 20000);
});

test('/api/orders/:id/pay is retired and returns 410 Gone', async () => {
  const { buyer, orderResult } = await setupTestOrder(10, 20);

  let errorCaught = null;
  await orderController.pay(
    {
      params: { id: orderResult.orderId },
      body: { method: 'upi' },
      user: { id: buyer._id.toString(), role: 'buyer' },
    },
    { json: () => {} },
    (err) => { errorCaught = err; }
  );

  assert.ok(errorCaught);
  assert.strictEqual(errorCaught.status, 410, 'Must return 410 Gone');
  assert.match(errorCaught.message, /retired/i);

  const order = await Order.findById(orderResult.orderId);
  assert.strictEqual(order.paymentStatus, 'pending', 'Order paymentStatus must never be set to paid');
});

test('server starts with no Razorpay keys and returns 503 for payment creation', async () => {
  // Temporarily unset test gateway
  setGatewayForTests(null);
  const originalKey = process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;

  const gw = getGateway();
  assert.strictEqual(gw.isConfigured(), false);

  const { buyer, orderResult } = await setupTestOrder(5, 20);

  await assert.rejects(
    () => paymentService.createPaymentForOrder(
      { id: buyer._id.toString(), role: 'buyer' },
      orderResult.orderId,
      'idem_no_keys'
    ),
    { status: 503 }
  );

  // Restore test gateway
  process.env.RAZORPAY_KEY_ID = originalKey || 'rzp_test_restore';
  setGatewayForTests(fakeGateway);
});
