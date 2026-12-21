const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { User, Product, Order, InventoryReservation, Payment, Refund, FarmerLedgerEntry } = require('../models');
const { setGatewayForTests } = require('../config/razorpay');
const refundService = require('../services/refundService');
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
    getKeyId: () => 'rzp_test_refund_key',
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
      const id = `rfnd_fake_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const refund = { id, payment_id: paymentId, amount: amountPaise, status: 'processing', notes, receipt };
      refunds.set(id, refund);
      return refund;
    },
    fetchRefund: async (id) => refunds.get(id) || null,
    verifyCheckoutSignature: () => true,
    verifyWebhookSignature: () => true,
    _addPayment: (p) => {
      payments.set(p.id, p);
      return p;
    },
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
  await mongod.stop();
});

test.beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Product.deleteMany({}),
    Order.deleteMany({}),
    InventoryReservation.deleteMany({}),
    Payment.deleteMany({}),
    Refund.deleteMany({}),
    FarmerLedgerEntry.deleteMany({}),
  ]);
});

async function setupPaidOrder({ qtyKg = 10, pricePerKg = 50 } = {}) {
  const farmer = await User.create({
    firstName: 'Ramesh',
    lastName: 'Patel',
    email: `farmer_${Date.now()}_${Math.random()}@test.com`,
    passwordHash: 'hashed_password_123',
    role: 'farmer',
    mobile: '9876543210',
    status: 'active',
  });

  const buyer = await User.create({
    firstName: 'Pooja',
    lastName: 'Shah',
    email: `buyer_${Date.now()}_${Math.random()}@test.com`,
    passwordHash: 'hashed_password_123',
    role: 'buyer',
    mobile: '9876543211',
    status: 'active',
  });

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Wheat',
    category: 'grains',
    quantityKg: qtyKg * 2,
    pricePerKg,
    status: 'active',
    location: 'Nashik',
    availableFrom: '2026-03-01',
  });

  const orderResult = await createOrder({
    buyerId: buyer._id.toString(),
    orderType: 'individual',
    deliveryAddress: 'Nashik Market',
    items: [{ productId: product._id.toString(), quantityKg: qtyKg }],
  });

  const paymentData = await paymentService.createPaymentForOrder(
    { id: buyer._id.toString(), role: 'buyer' },
    orderResult.orderId,
    `idem_key_${Date.now()}_${Math.random()}`
  );

  const gwPaymentId = `pay_cap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  fakeGateway._addPayment({
    id: gwPaymentId,
    order_id: paymentData.gatewayOrderId,
    amount: paymentData.amountPaise,
    currency: 'INR',
    status: 'captured',
  });

  await paymentService.verifyCheckout({
    userId: buyer._id.toString(),
    orderId: orderResult.orderId,
    razorpay_order_id: paymentData.gatewayOrderId,
    razorpay_payment_id: gwPaymentId,
    razorpay_signature: 'dummy_sig',
  });

  const order = await Order.findById(orderResult.orderId);
  const payment = await Payment.findOne({ order: order._id, status: 'captured' });

  return { farmer, buyer, product, order, payment };
}

test('refund pending never shown as refunded', async () => {
  const { order } = await setupPaidOrder({ qtyKg: 10, pricePerKg: 100 });
  assert.strictEqual(order.paymentStatus, 'paid');

  const refund = await refundService.createRefund({
    orderId: order._id,
    reason: 'buyer_cancelled',
    requestedBy: order.buyer,
  });

  assert.strictEqual(refund.status, 'processing');
  assert.strictEqual(refund.amountPaise, 100000); // 10 * 100 * 100 = 100000 paise

  const freshOrder = await Order.findById(order._id);
  // Must be refund_pending, NEVER refunded before authoritative gateway confirmation
  assert.strictEqual(freshOrder.paymentStatus, 'refund_pending');
  assert.notStrictEqual(freshOrder.paymentStatus, 'refunded');
});

test('duplicate refund.processed webhook has no second effect', async () => {
  const { order } = await setupPaidOrder({ qtyKg: 5, pricePerKg: 40 }); // 20000 paise
  const refund = await refundService.createRefund({
    orderId: order._id,
    reason: 'buyer_cancelled',
  });

  const gwRefundId = refund.gatewayRefundId;
  assert.ok(gwRefundId);

  // First webhook processing
  const res1 = await refundService.handleRefundProcessed(gwRefundId, { id: gwRefundId });
  assert.strictEqual(res1.status, 'processed');

  const orderAfterFirst = await Order.findById(order._id);
  assert.strictEqual(orderAfterFirst.paymentStatus, 'refunded');

  const adjustmentsFirst = await FarmerLedgerEntry.find({ order: order._id, type: 'adjustment' });
  assert.strictEqual(adjustmentsFirst.length, 1);

  // Duplicate webhook delivery
  const res2 = await refundService.handleRefundProcessed(gwRefundId, { id: gwRefundId });
  assert.strictEqual(res2.status, 'processed');

  // Verify no duplicate adjustment rows created
  const adjustmentsSecond = await FarmerLedgerEntry.find({ order: order._id, type: 'adjustment' });
  assert.strictEqual(adjustmentsSecond.length, 1, 'Duplicate webhook must not create a second adjustment row');
});

test('refund amount cannot exceed captured amount', async () => {
  const { order } = await setupPaidOrder({ qtyKg: 10, pricePerKg: 50 }); // 50000 paise total

  // Attempting to refund more than 50000 paise must throw 400
  await assert.rejects(
    async () => {
      await refundService.createRefund({
        orderId: order._id,
        amountPaise: 60000,
        reason: 'excess_refund_test',
      });
    },
    /exceeds available refundable balance/
  );
});

test('partial refund adjusts correct item and farmer ledger', async () => {
  const { order, farmer } = await setupPaidOrder({ qtyKg: 10, pricePerKg: 50 });
  const item = order.items[0];

  // Initiate partial refund for half the amount (25000 paise)
  const refund = await refundService.createRefund({
    orderId: order._id,
    itemId: item._id,
    amountPaise: 25000,
    reason: 'quality_defect_partial',
  });

  assert.strictEqual(refund.status, 'processing');
  const pendingOrder = await Order.findById(order._id);
  assert.strictEqual(pendingOrder.paymentStatus, 'refund_pending');

  // Authoritative processed confirmation
  await refundService.handleRefundProcessed(refund.gatewayRefundId);

  const updatedOrder = await Order.findById(order._id);
  assert.strictEqual(updatedOrder.paymentStatus, 'partially_refunded');

  // Verify ledger adjustment row
  const adjustment = await FarmerLedgerEntry.findOne({ order: order._id, type: 'adjustment' });
  assert.ok(adjustment);
  assert.strictEqual(String(adjustment.farmer), String(farmer._id));
  assert.strictEqual(adjustment.amountPaise, -25000);
  assert.strictEqual(adjustment.status, 'payable');
});

test('refund.failed webhook sets refund failed and order never stays refunded', async () => {
  const { order } = await setupPaidOrder({ qtyKg: 10, pricePerKg: 50 });

  const refund = await refundService.createRefund({
    orderId: order._id,
    reason: 'buyer_cancelled',
  });

  assert.strictEqual(refund.status, 'processing');

  // Webhook reports gateway failure
  await refundService.handleRefundFailed(refund.gatewayRefundId, 'Bank rejected refund');

  const failedRefund = await Refund.findById(refund._id);
  assert.strictEqual(failedRefund.status, 'failed');
  assert.strictEqual(failedRefund.failureReason, 'Bank rejected refund');

  const orderAfterFailure = await Order.findById(order._id);
  // Must revert to paid, NEVER remain refunded or refund_pending
  assert.strictEqual(orderAfterFailure.paymentStatus, 'paid');
  assert.notStrictEqual(orderAfterFailure.paymentStatus, 'refunded');
  assert.notStrictEqual(orderAfterFailure.paymentStatus, 'refund_pending');
});

test('buyer cancel on paid order triggers refundService and transitions to refund_pending', async () => {
  const { order, buyer } = await setupPaidOrder({ qtyKg: 10, pricePerKg: 50 });
  assert.strictEqual(order.paymentStatus, 'paid');

  let responseData = null;
  await orderController.cancel(
    {
      params: { id: order._id.toString() },
      user: { id: buyer._id.toString(), role: 'buyer' },
      body: { reason: 'buyer_cancelled' },
    },
    { json: (data) => { responseData = data; } },
    (err) => { if (err) throw err; }
  );

  assert.ok(responseData?.success);

  const freshOrder = await Order.findById(order._id);
  assert.strictEqual(freshOrder.status, 'cancelled');
  assert.strictEqual(freshOrder.paymentStatus, 'refund_pending');

  const createdRefund = await Refund.findOne({ order: order._id });
  assert.ok(createdRefund);
  assert.strictEqual(createdRefund.status, 'processing');
  assert.strictEqual(createdRefund.amountPaise, 50000);
});
