const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const {
  User,
  Product,
  Order,
  InventoryReservation,
  Payment,
  Refund,
  FarmerLedgerEntry,
} = require('../models');

const inventoryService = require('../services/inventoryService');
const orderService = require('../services/orderService');
const paymentService = require('../services/paymentService');
const reconciliationService = require('../services/reconciliationService');
const { getGateway } = require('../config/razorpay');

const { setGatewayForTests } = require('../config/razorpay');

let mongod;
let fakeGateway;

function setupFakeGateway() {
  const refunds = new Map();
  return {
    isConfigured: () => true,
    getKeyId: () => 'rzp_test_key_blockers',
    createOrder: async ({ amount, currency, receipt }) => ({
      id: `order_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      amount,
      currency,
      receipt,
      status: 'created',
    }),
    createRefund: async (paymentId, { amountPaise, notes = {} }) => {
      const id = `rfnd_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const refund = { id, paymentId, amountPaise, notes, status: 'processed' };
      refunds.set(id, refund);
      return refund;
    },
    fetchPayment: async (id) => ({ id, status: 'captured', amount: 50000, currency: 'INR' }),
    fetchPaymentsOfOrder: async () => ({ items: [] }),
    verifyCheckoutSignature: () => true,
    verifyWebhookSignature: () => true,
  };
}

test.before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  fakeGateway = setupFakeGateway();
  setGatewayForTests(fakeGateway);
});

test.after(async () => {
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test.beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

async function createFarmer(name = 'Ramesh') {
  return User.create({
    firstName: name,
    lastName: 'Kumar',
    email: `${name.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.com`,
    mobile: '9876543210',
    passwordHash: 'valid_hash_value',
    role: 'farmer',
    isVerified: true,
  });
}

async function createBuyer(name = 'Priya') {
  return User.create({
    firstName: name,
    lastName: 'Sharma',
    email: `${name.toLowerCase()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}@example.com`,
    mobile: '9876543211',
    passwordHash: 'valid_hash_value',
    role: 'buyer',
  });
}

test('Blocker 1: Active reservations within TTL are NEVER swept by recoverIncompleteOperations', async () => {
  const farmer = await createFarmer('FarmerB1');
  const buyer = await createBuyer('BuyerB1');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Fresh Tomatoes',
    category: 'vegetables',
    quantityKg: 100,
    pricePerKg: 30,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  // Create an active reservation (within 15 minute TTL)
  const reservation = await inventoryService.reserve(
    [{ productId: product._id.toString(), quantityKg: 25 }],
    buyer._id,
    15
  );

  assert.strictEqual(reservation.status, 'active');
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 75);

  // Run recoverIncompleteOperations
  const recovered = await inventoryService.recoverIncompleteOperations('scheduled_check');

  // Reservation MUST remain active and stock unchanged
  const checkRes = await InventoryReservation.findById(reservation._id);
  assert.strictEqual(checkRes.status, 'active', 'Healthy reservation must remain active');
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 75, 'Stock must NOT be restored prematurely');
});

test('Blocker 2: Reconciliation auto-heals captured payment whose order remained awaiting_payment', async () => {
  const farmer = await createFarmer('FarmerB2');
  const buyer = await createBuyer('BuyerB2');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Alphonso Mangoes',
    category: 'fruits',
    quantityKg: 100,
    pricePerKg: 200,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderRes = await orderService.createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Pune Market Yard',
    items: [{ productId: product._id.toString(), quantityKg: 10 }],
  });

  const order = await Order.findById(orderRes.orderId);
  assert.strictEqual(order.status, 'awaiting_payment');

  // Simulate a payment that was captured at gateway and marked captured on Payment record,
  // but crashed before order was marked paid
  const payment = await Payment.create({
    order: order._id,
    buyer: buyer._id,
    amountPaise: 200000,
    currency: 'INR',
    gateway: 'razorpay',
    gatewayOrderId: 'order_gw_test_123',
    gatewayPaymentId: 'pay_gw_test_123',
    status: 'captured',
    idempotencyKey: 'idem_key_b2',
    capturedAt: new Date(),
  });

  // Run reconciliation
  const summary = await reconciliationService.reconcile();
  assert.ok(summary.ordersHealed >= 1, 'Should heal at least one order');

  const updatedOrder = await Order.findById(order._id);
  assert.strictEqual(updatedOrder.paymentStatus, 'paid', 'Order must be updated to paid');
  assert.strictEqual(updatedOrder.status, 'pending', 'Order status must advance to pending');

  // Verify farmer ledger entry was generated
  const ledgerExists = await FarmerLedgerEntry.exists({ order: order._id });
  assert.ok(ledgerExists, 'Farmer ledger entry must exist');
});

test('Blocker 3: Duplicate payment on already-paid order triggers full refund without double decrementing stock', async () => {
  const farmer = await createFarmer('FarmerB3');
  const buyer = await createBuyer('BuyerB3');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Organic Wheat',
    category: 'grains',
    quantityKg: 200,
    pricePerKg: 40,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderRes = await orderService.createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Delhi Mandi',
    items: [{ productId: product._id.toString(), quantityKg: 50 }],
  });

  // Stock decremented by 50 to 150
  assert.strictEqual((await Product.findById(product._id)).quantityKg, 150);

  const order = await Order.findById(orderRes.orderId);

  // First payment captured successfully
  const payment1 = await Payment.create({
    order: order._id,
    buyer: buyer._id,
    amountPaise: 200000,
    currency: 'INR',
    gateway: 'razorpay',
    gatewayOrderId: 'order_gw_p1',
    gatewayPaymentId: 'pay_gw_p1',
    status: 'created',
    idempotencyKey: 'idem_p1',
  });

  await paymentService.markCaptured(
    payment1,
    { id: 'pay_gw_p1', amount: 200000, status: 'captured' },
    'test_first_payment'
  );

  const paidOrder = await Order.findById(order._id);
  assert.strictEqual(paidOrder.paymentStatus, 'paid');

  // Second duplicate payment arrives (e.g. buyer opened two tabs or paid twice)
  const payment2 = await Payment.create({
    order: order._id,
    buyer: buyer._id,
    amountPaise: 200000,
    currency: 'INR',
    gateway: 'razorpay',
    gatewayOrderId: 'order_gw_p2',
    gatewayPaymentId: 'pay_gw_p2',
    status: 'created',
    idempotencyKey: 'idem_p2',
  });

  await paymentService.markCaptured(
    payment2,
    { id: 'pay_gw_p2', amount: 200000, status: 'captured' },
    'test_second_duplicate_payment'
  );

  // Stock must NOT have been decremented again (must still be 150)
  const finalProduct = await Product.findById(product._id);
  assert.strictEqual(finalProduct.quantityKg, 150, 'Stock must not be decremented twice');

  // Second payment should trigger refund
  const refund = await Refund.findOne({ payment: payment2._id });
  assert.ok(refund, 'A refund must be initiated for the duplicate payment');
  assert.strictEqual(refund.reason, 'duplicate_payment_already_paid');
});

test('Blocker 4: Payment retry after failure derives fresh attempt key without unique index collision', async () => {
  const farmer = await createFarmer('FarmerB4');
  const buyer = await createBuyer('BuyerB4');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Basmati Rice',
    category: 'grains',
    quantityKg: 100,
    pricePerKg: 90,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderRes = await orderService.createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Amritsar Road',
    items: [{ productId: product._id.toString(), quantityKg: 10 }],
  });

  const order = await Order.findById(orderRes.orderId);

  // First payment attempt created with key 'idem_shared_key'
  const payAttempt1 = await paymentService.createPaymentForOrder(buyer, order._id, 'idem_shared_key');
  assert.ok(payAttempt1.paymentId);

  const payment1 = await Payment.findById(payAttempt1.paymentId);
  // Mark this payment failed
  await paymentService.handlePaymentFailed(payment1, 'BAD_CVV', 'CVV verification failed');

  // Verify Order paymentStatus was updated to 'failed' for UI banners
  const failedOrder = await Order.findById(order._id);
  assert.strictEqual(failedOrder.paymentStatus, 'failed');

  // Second payment attempt with the same idempotency key (frontend retry without reload)
  // MUST NOT throw MongoDB duplicate key error (E11000)
  const payAttempt2 = await paymentService.createPaymentForOrder(buyer, order._id, 'idem_shared_key');
  assert.ok(payAttempt2.paymentId);
  assert.notStrictEqual(payAttempt2.paymentId, payAttempt1.paymentId, 'Should create new payment attempt');

  const payment2 = await Payment.findById(payAttempt2.paymentId);
  assert.strictEqual(payment2.status, 'created');
  assert.ok(payment2.idempotencyKey.includes('_att2'), 'Should append attempt suffix');
});

test('High Priority: Minimum payment amount check (< 100 paise rejected with 400)', async () => {
  const farmer = await createFarmer('FarmerHP1');
  const buyer = await createBuyer('BuyerHP1');

  const reservation = await InventoryReservation.create({
    buyer: buyer._id,
    status: 'active',
    items: [],
    expiresAt: new Date(Date.now() + 15 * 60 * 1000),
  });

  // Create an order with zero/negligible amount
  const order = await Order.create({
    buyer: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Sample Address',
    items: [],
    totalAmount: 0.5,
    originalTotalPaise: 50, // 50 paise < 100 paise (₹1)
    status: 'awaiting_payment',
    paymentStatus: 'pending',
    reservation: reservation._id,
  });

  await assert.rejects(
    async () => {
      await paymentService.createPaymentForOrder(buyer, order._id, 'idem_low_amt');
    },
    (err) => {
      assert.strictEqual(err.statusCode, 400);
      assert.ok(err.message.includes('100 paise') || err.message.includes('₹1.00'));
      return true;
    }
  );
});

test('High Priority: cancelOrder sanitizes cancelReason against VALID_CANCEL_REASONS enum', async () => {
  const farmer = await createFarmer('FarmerHP2');
  const buyer = await createBuyer('BuyerHP2');

  const product = await Product.create({
    farmer: farmer._id,
    name: 'Turmeric',
    category: 'other',
    quantityKg: 50,
    pricePerKg: 150,
    grade: 'A',
    availableFrom: '2026-10-15',
    status: 'active',
  });

  const orderRes = await orderService.createOrder({
    buyerId: buyer._id,
    orderType: 'individual',
    deliveryAddress: 'Kochi Port',
    items: [{ productId: product._id.toString(), quantityKg: 5 }],
  });

  // Attempt cancel with arbitrary client string
  const cancelled = await orderService.cancelOrder({
    orderId: orderRes.orderId,
    actorId: buyer._id,
    actorRole: 'buyer',
    reason: 'arbitrary_injection_attempt_123',
  });

  assert.strictEqual(cancelled.status, 'cancelled');
  assert.strictEqual(cancelled.cancelReason, 'buyer_cancelled', 'Must sanitize to default buyer_cancelled');
});
